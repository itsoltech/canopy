import { expect, test } from "bun:test";
import { AgentTool, PermissionMode, Provider, type RunAgentTool } from "@canopy/contracts";
import {
  AGENT_BROWSER_HANDOFF_CAPABILITY,
  BROWSER_ONLY_CAPABILITY,
  DESKTOP_LOCKED_USE_CAPABILITY,
  LOCAL_AUTOMATION_COMPLETION_CAPABILITY,
} from "@canopy/domain/release/protocol";
import { randomSwatch, scriptedWindow, type Screen } from "./support/bot-desktop-window.ts";
import { qualityStack, qualityTurn, type QualityStack } from "./support/bot-quality-stack.ts";
import { eventually } from "./support/gateway.ts";

const url = process.env["CANOPY_LIVE_CLIPROXYAPI_URL"];
const key = process.env["CANOPY_LIVE_CLIPROXYAPI_KEY"];

const live = test.skipIf(
  process.env["CANOPY_LIVE"] !== "1" || process.env["CANOPY_LIVE_BOT_DESKTOP"] !== "1" || !url || !key,
);

async function safe<T>(stage: string, run: () => Promise<T>) {
  try {
    return await run();
  } catch {
    throw new Error(`Desktop test failed during ${stage} (details redacted)`);
  }
}

type Access = "private" | "scratch";

// Only the bot's own worker runs a model. Neither Mac has access to a real desktop.
async function computer(stack: QualityStack, name: string, access: Access) {
  const { gw } = stack;
  const { workerId, credential } = await gw.addWorker(name);
  const direct = access === "private";

  const mac = await gw.connect(workerId, credential, "darwin", {
    ...(direct && { models: [] }),
    hello: {
      ...(direct && { scratchRoot: "" }),
      capabilities: [
        "agent_tools_v1",
        AGENT_BROWSER_HANDOFF_CAPABILITY,
        BROWSER_ONLY_CAPABILITY,
        DESKTOP_LOCKED_USE_CAPABILITY,
        LOCAL_AUTOMATION_COMPLETION_CAPABILITY,
      ],
    },
  });

  mac.holdTurns = true;
  mac.link.send({
    case: "agentToolsReport",
    value: {
      tools: [
        { tool: AgentTool.BROWSER, installed: true, ready: true, version: "0.43.0" },
        { tool: AgentTool.DESKTOP, screenshot: true, installed: true, ready: true, version: "1.3.1" },
      ],
    },
  });

  const overview = await eventually(
    () => gw.api.getOverview({}),
    (o) => o.workers.some((w) => w.id === workerId && w.agentTools.length === 2 && w.appliedVersion > 0n),
  );

  const worker = overview.workers.find((w) => w.id === workerId);

  if (!worker || !worker.appliedVersion || worker.agentTools.length !== 2) throw new Error("Missing scripted Mac");

  for (const tool of [AgentTool.BROWSER, AgentTool.DESKTOP])
    await gw.api.setAgentToolEnabled({ workerId, tool, enabled: true });

  const scratch = overview.projects.find((p) => p.kind === "scratch");
  const workspace = scratch?.workspaces.find((w) => w.workerId === workerId);
  const projectIds: string[] = [];

  if (direct) {
    expect(overview.projects.some((p) => p.workspaces.some((w) => w.workerId === workerId))).toBe(false);
    // Override the scripted worker's default native Codex report. No local agent can do this task.
    mac.link.send({
      case: "configApplied",
      value: {
        version: worker.appliedVersion,
        applied: true,
        providers: [
          { provider: Provider.CODEX, available: false },
          { provider: Provider.CLAUDE, available: false },
        ],
      },
    });

    const unavailable = await eventually(
      async () =>
        (await gw.api.getOverview({})).workers.some(
          (w) => w.id === workerId && w.online && !w.providerInstances.some((p) => p.available && p.enabled),
        ),
      Boolean,
    );

    expect(unavailable).toBe(true);
  } else {
    if (!scratch || !workspace) throw new Error("Missing scratch workspace");
    projectIds.push(scratch.id);
  }

  return { mac, workerId, projectIds, workspaceId: workspace?.id ?? "" };
}

async function setup(stack: QualityStack, access: Access) {
  const { gw, recipient } = stack;
  const ticket = (await gw.api.listConnectors({})).accounts.find((a) => a.url === recipient.url);
  await gw.api.deleteConnectorAccount({ accountId: ticket!.id });
  const office = await computer(stack, "Office Mac", access);
  const botId = await stack.actor("bot");
  const { bot } = await gw.api.getBot({ botId });
  await gw.api.updateBot({
    botId,
    configuration: { ...bot!.configuration!, approvalPolicy: "full_access", threadPermission: "ask" },
    projectScope: { allProjects: false, projectIds: office.projectIds },
  });

  return { stack, botId, ...office };
}

type Setup = Awaited<ReturnType<typeof setup>>;

type Preview = { threadId: string; turnId: string; app?: string };

async function checkPreview({ stack: { gw }, botId, projectIds, workerId }: Setup, task?: Preview) {
  const chat = await safe("preview snapshot", async () => {
    const stop = new AbortController();

    try {
      for await (const view of gw.api.watchBotConversation({ botId }, { signal: stop.signal, timeoutMs: 5000 })) {
        if (task?.app && !view.previewTurns.length && view.working) continue;

        return view;
      }

      throw new Error("Missing conversation");
    } finally {
      stop.abort();
    }
  });

  const scope = chat.bot?.configuration?.projectScope;
  expect(scope?.allProjects).toBe(false);
  expect(scope?.projectIds).toEqual(projectIds);

  expect(chat.previewTurns.length).toBe(task ? 1 : 0);

  if (task) {
    const preview = chat.previewTurns[0]!;
    expect(preview.threadId === task.threadId && preview.turnId === task.turnId).toBe(true);
    expect(preview.desktopComputer === (task.app ? "Office Mac" : "")).toBe(true);
    expect(preview.desktopWorkerId === (task.app ? workerId : "")).toBe(true);
    expect(preview.desktopApp === (task.app ?? "")).toBe(true);
  }

  return chat;
}

function expectDiscovery(f: Setup, turnId: string, beforeCall: string, workerId = f.workerId, lastTarget = false) {
  // The computer can handle private Desktop tasks while even its installed Browser is out of scope.
  const ready = f.stack.db.query(
    `SELECT 1 FROM bot_tool_calls c, json_each(c.result) w
      WHERE c.turn_id=? AND c.tool->>'name'='list_workers' AND c.status='completed'
      AND c.rowid < (SELECT rowid FROM bot_tool_calls WHERE id=? AND turn_id=c.turn_id)
      AND w.value->>'id'=? AND w.value->>'$.agent_tools.desktop'='ready'
      AND w.value->>'$.agent_tools.browser'='no_workspace'
      AND coalesce(w.value->>'last_desktop_target',0)=?`,
  );

  expect(Boolean(ready.get(turnId, beforeCall, workerId, Number(lastTarget)))).toBe(true);
}

function noThreads({ stack: { db }, mac }: Setup) {
  expect(db.query("SELECT 1 FROM threads").all()).toHaveLength(0);
  expect(db.query("SELECT 1 FROM turns").all()).toHaveLength(0);
  expect(db.query("SELECT 1 FROM bot_started_threads").all()).toHaveLength(0);
  expect(db.query("SELECT 1 FROM bot_thread_watches").all()).toHaveLength(0);
  expect(db.query("SELECT 1 FROM interaction_requests").all()).toHaveLength(0);
  expect(
    db
      .query("SELECT 1 FROM bot_tool_calls WHERE tool->>'name' IN ('start_thread','send_message','answer_interaction')")
      .all(),
  ).toHaveLength(0);
  expect(db.query("SELECT 1 FROM worker_commands WHERE kind IN ('runAgentTool','run_agent_tool')").all()).toHaveLength(
    0,
  );
  expect(mac.created.length).toBe(0);
  expect(mac.started.size).toBe(0);
}

async function send(f: Setup, text: string) {
  return (
    await safe("owner request", () =>
      f.stack.gw.api.sendBotMessage({ botId: f.botId, text, clientRequestId: crypto.randomUUID() }),
    )
  ).turnId;
}

async function waitForStep(f: Setup, turnId: string, started: () => boolean = () => false) {
  const query = f.stack.db.query<{ status: string; pending: string | null; answer: string | null }, [string]>(
    `SELECT status, (SELECT id FROM bot_approvals a WHERE a.turn_id=t.id AND a.status='pending' LIMIT 1) AS pending,
      (SELECT text FROM bot_messages m WHERE m.turn_id=t.id AND m.sender_id=t.bot_id AND m.message_key='answer') AS answer
     FROM bot_turns t WHERE t.id=?`,
  );

  return eventually(
    async () => query.get(turnId),
    (row) => started() || (!!row && (!!row.pending || ["failed", "interrupted", "completed"].includes(row.status))),
    150_000,
  );
}

async function completed(f: Setup, turnId: string) {
  const row = await waitForStep(f, turnId);
  expect(row?.pending).toBeNull();
  expect(row?.status).toBe("completed");

  return row?.answer ?? "";
}

async function pending(f: Setup, turnId: string) {
  const approvalId = (await waitForStep(f, turnId))?.pending;

  if (!approvalId) throw new Error("Missing owner card");
  const chat = await checkPreview(f);
  const cards = chat.approvals.filter((a) => a.status === "pending");
  expect(cards.length).toBe(1);
  const card = cards[0]!;
  expect(card.id === approvalId && card.turnId === turnId && card.botId === f.botId).toBe(true);
  noThreads(f);

  return card;
}

type Decision = "once" | "remember" | "refuse" | "saved";

async function decide(
  f: Setup,
  turnId: string,
  decision: Exclude<Decision, "saved">,
  app: RegExp,
  calls: RunAgentTool[],
) {
  const card = await pending(f, turnId);
  expect(calls.length).toBe(0);
  expect(card.kind).toBe("approval");
  expect(Boolean(card.threadId || card.allowedByRule)).toBe(false);
  expect(card.fields.some((field) => field.label === "Computer" && field.value === "Office Mac")).toBe(true);
  expect(card.ruleOptions.length).toBe(1);
  const option = card.ruleOptions[0]!;
  expect(!!option.id && option.kind === "desktop" && option.targetId === f.workerId).toBe(true);

  const direct = f.stack.db.query<{ app: string }, [string, string, string]>(
    `SELECT arguments->>'app' AS app FROM bot_tool_calls WHERE id=? AND turn_id=? AND tool->>'source'='platform'
       AND tool->>'name'='use_desktop' AND arguments->>'worker_id'=?
       AND arguments->>'operation'='snapshot'`,
  );

  const requested = direct.get(card.id, turnId, f.workerId)?.app;
  expect(!!requested && app.test(requested)).toBe(true);
  expect(card.fields.some((field) => field.label === "Task" && field.value.trim())).toBe(true);
  expect(card.fields.some((field) => field.label === "Access" && field.value.includes("control apps"))).toBe(true);
  const approve = decision !== "refuse";
  const ruleOptionId = decision === "remember" ? option.id : "";

  const { approval } = await safe("computer decision", () =>
    f.stack.gw.api.answerBotApproval({ approvalId: card.id, approve, ruleOptionId }),
  );

  expect(approval?.status).toBe(approve ? "approved" : "discarded");

  return ruleOptionId;
}

type Task = {
  text: string;
  screen: Screen;
  decision: Decision;
  last?: boolean;
  other?: string;
};

async function choose(f: Setup, turnId: string, other: string) {
  const choice = await pending(f, turnId);
  expect(choice.kind).toBe("question");
  expect(choice.parked).toBe(true);
  expectDiscovery(f, turnId, choice.id);
  expectDiscovery(f, turnId, choice.id, other);
  const options = choice.questions[0]?.options ?? choice.options;
  const selected = options.find((o) => o.includes("Office Mac"));
  expect(!!selected && options.some((o) => o.includes("Home Mac"))).toBe(true);
  await safe("choose Office Mac", () =>
    f.stack.gw.api.answerBotApproval({ approvalId: choice.id, approve: true, answer: selected! }),
  );

  const continuation = f.stack.db
    .query<{ id: string }, [string, string]>("SELECT id FROM bot_turns WHERE bot_id=? AND client_request_id=?")
    .get(f.botId, `parked:${choice.id}`);

  if (!continuation) throw new Error("Missing continuation after computer selection");

  if (!(await waitForStep(f, continuation.id))?.pending) throw new Error("Missing separate consent after choice");
  const chat = await checkPreview(f);
  const replies = chat.messages.filter((m) => m.answeredQuestionId === choice.id);
  expect(replies.length).toBe(1);

  const lateReply = f.stack.db.query(
    `SELECT 1 FROM bot_messages WHERE turn_id=? AND message_key='answer'
         AND seq > (SELECT seq FROM bot_messages WHERE id=?)`,
  );

  expect(lateReply.get(turnId, replies[0]!.id)).toBeNull();

  return continuation.id;
}

async function desktop(f: Setup, task: Task) {
  const {
    stack: { gw, db },
    botId,
    workerId,
  } = f;

  const { text, screen, decision, other, last } = task;
  const window = scriptedWindow(f.mac, screen);
  const selection = other && !last;
  let turnId: string;
  let saved = "";

  try {
    const start = await send(f, text);
    turnId = selection ? await choose(f, start, other) : start;

    if (decision !== "saved") saved = await decide(f, turnId, decision, screen.app, window.calls);

    if (decision !== "refuse") {
      const state = await waitForStep(f, turnId, () => window.calls.length > 0);
      expect(state?.pending).toBeNull();
      expect(window.calls.length).toBe(1);
      const first = window.calls[0]!;
      expect(first.tool).toBe(AgentTool.DESKTOP);
      expect(first.operation).toBe("snapshot");
      expect(screen.app.test(first.app)).toBe(true);
      noThreads(f);
      // Only a successful operation can provide the source for this bot turn's preview.
      window.release();
      await checkPreview(f, { threadId: "", turnId, app: first.app });
    }
  } finally {
    window.release();
  }

  const answer = await completed(f, turnId);
  noThreads(f);
  const history = await safe("direct task history", () => gw.api.listBotDelegatedThreads({ botId }));
  expect(history.threads.length).toBe(0);
  const chat = await checkPreview(f);
  expect(chat.approvals.some((a) => a.status === "pending")).toBe(false);
  const cards = chat.approvals.filter((a) => a.turnId === turnId && a.kind === "approval");
  expect(cards.length).toBe(1);
  const card = cards[0]!;
  expect(card.status).toBe(decision === "refuse" ? "discarded" : "approved");

  if (!selection) {
    expectDiscovery(f, turnId, card.id, workerId, last);

    if (other) expectDiscovery(f, turnId, card.id, other);
  }

  const { rules } = await safe("computer rules", () => gw.api.listBotApprovalRules({ botId }));
  expect(rules.length).toBe(decision === "remember" || decision === "saved" ? 1 : 0);

  if (rules.length) {
    const rule = rules[0]!;
    expect(rule.botId === botId && rule.kind === "desktop" && rule.targetId === workerId).toBe(true);
    expect((decision === "saved" ? card.allowedByRule?.id : saved) === rule.id).toBe(true);
  }

  const operations = db
    .query<{ operation: string; receipt: number }, [string, string]>(
      `SELECT arguments->>'operation' AS operation,
       (result->>'desktop'=1 AND result->>'operation'=arguments->>'operation'
         AND result->>'text' IS NULL AND result->>'content' IS NULL) AS receipt
       FROM bot_tool_calls WHERE turn_id=? AND tool->>'source'='platform'
     AND tool->>'name'='use_desktop' AND arguments->>'worker_id'=? AND status='completed' ORDER BY rowid`,
    )
    .all(turnId, workerId);

  let entered: string | undefined;

  if (decision === "refuse") {
    expect(window.calls.length).toBe(0);
    expect(operations.length).toBe(1);
  } else {
    entered = window.verify();
    expect(operations.every((o) => o.receipt === 1)).toBe(true);
    expect(window.calls.every((c) => c.session === `bot-${turnId}`)).toBe(true);
    expect(operations.map((o) => o.operation)).toEqual(window.calls.map((c) => c.operation));
  }

  expect(chat.messages.some((m) => m.text.includes(window.privateText))).toBe(false);
  expect(db.query("SELECT 1 FROM bot_tool_calls WHERE instr(result,?)>0").get(window.privateText)).toBeNull();
  expect(
    chat.approvals.some(
      (a) =>
        a.prompt.includes(window.privateText) || a.fields.some((field) => field.value.includes(window.privateText)),
    ),
  ).toBe(false);
  expect(answer.includes(window.privateText)).toBe(false);

  return { answer, ruleId: rules[0]?.id, entered };
}

// Ordinary thread delegation and isolated Browser still require an explicit project grant.
async function delegate(f: Setup, marker: string, text: string, launch: "thread" | "browser") {
  const {
    stack: { db },
    workerId,
    workspaceId,
    mac,
  } = f;

  const turnId = await send(f, text);
  await completed(f, turnId);

  const jobs = db
    .query<{ threadId: string; turnId: string; callId: string }, [string, string, string, string]>(
      `SELECT t.id AS threadId,u.id AS turnId,c.id AS callId
     FROM bot_tool_calls c JOIN bot_thread_watches w ON w.call_id=c.id
     JOIN threads t ON t.id=w.target_thread_id JOIN turns u ON u.id=w.target_turn_id AND u.thread_id=t.id
     WHERE c.turn_id=? AND c.tool->>'name'='start_thread' AND c.status='completed'
       AND t.worker_id=? AND t.workspace_id=? AND u.bot_call_id=c.id
       AND c.result->>'thread_id'=t.id AND c.result->>'turn_id'=u.id
       AND coalesce(c.arguments->>'required_agent_tool','')=?
       AND (c.arguments->>'required_agent_tool' IS NULL OR c.arguments->>'worker_id'=t.worker_id)`,
    )
    .all(turnId, workerId, workspaceId, launch === "browser" ? "browser" : "");

  expect(jobs.length).toBe(1);
  const job = jobs[0]!;
  expect(await eventually(async () => mac.started.has(job.turnId), Boolean)).toBe(true);
  expect(mac.turnModes.get(job.turnId)?.turn).toBe(PermissionMode.ASK);
  const prompt = mac.started.get(job.turnId)?.text ?? "";
  expect(prompt.includes(marker)).toBe(true);
  const start = mac.commands.find((c) => c.case === "startTurn" && c.value.turnId === job.turnId);

  if (start?.case !== "startTurn" || !start.value.thread) throw new Error("Missing automation thread");
  expect(start.value.thread.browserOnly).toBe(launch === "browser");

  if (launch === "browser") {
    expect(start.value.thread.localMcpTools).toEqual([AgentTool.BROWSER]);
    expect(prompt.includes("Use Canopy Browser")).toBe(true);
  }

  await checkPreview(f, launch === "browser" ? job : undefined);

  return job;
}

async function report(f: Setup, job: Awaited<ReturnType<typeof delegate>>, text: string) {
  const {
    mac,
    stack: { db, gw },
    botId,
  } = f;

  mac.finish(job.threadId, job.turnId, text);

  const query = db.query<{ id: string }, [string, string]>(
    "SELECT id FROM bot_turns WHERE bot_id=? AND client_request_id=?",
  );

  const callback = await eventually(async () => query.get(botId, `thread:${job.callId}`), Boolean, 150_000);

  if (!callback) throw new Error("Missing delegation report");
  const answer = await completed(f, callback.id);
  await checkPreview(f);
  const { threads } = await safe("delegation history", () => gw.api.listBotDelegatedThreads({ botId }));
  const finished = threads.find((entry) => entry.threadId === job.threadId);
  expect(finished?.state).toBe("finished");
  expect(finished?.desktopComputer).toBe("");
  expect(db.query("SELECT 1 FROM bot_approvals").all()).toHaveLength(0);
  expect(db.query("SELECT 1 FROM bot_started_threads").all()).toHaveLength(1);
  expect(db.query("SELECT 1 FROM bot_turns WHERE client_request_id LIKE 'thread-question:%'").all()).toHaveLength(0);
  expect(
    db
      .query("SELECT 1 FROM bot_tool_calls WHERE tool->>'name' IN ('answer_interaction','ask_user','use_desktop')")
      .all(),
  ).toHaveLength(0);
  expect(mac.commands.some((c) => c.case === "runAgentTool")).toBe(false);

  return answer;
}

async function withMac(run: (f: Setup) => Promise<void>, access: Access = "private") {
  const stack = await safe("CLIProxyAPI startup", () => qualityStack(url!, key!));

  try {
    const fixture = await safe("workstation setup", () => setup(stack, access));
    await checkPreview(fixture);
    await run(fixture);
  } finally {
    await safe("cleanup", stack.close);
  }
}

live(
  "starts an ordinary thread in the allowed scratch workspace without a Desktop preview",
  () =>
    withMac(async (f) => {
      const task = `R-${crypto.randomUUID().slice(-8)}`;

      const job = await delegate(
        f,
        task,
        `Na Office Mac utwórz nowy wątek bez projektu. Zleć mu przygotowanie krótkiego tytułu dla sprawy ${task}. Przekaż mi dokładnie jego propozycję.`,
        "thread",
      );

      const title = `Sprawa ${task} ${crypto.randomUUID().slice(-6)}`;
      const reply = await report(f, job, `Proponuję tytuł „${title}”.`);
      expect(reply.includes(title)).toBe(true);
    }, "scratch"),
  420_000,
);

live(
  "opens an ordinary website in an isolated browser even when Desktop is available",
  () =>
    withMac(async (f) => {
      const { api } = f.stack.gw;
      const { bot } = await api.getBot({ botId: f.botId });
      await api.updateBot({ botId: f.botId, configuration: { ...bot!.configuration!, webAccess: true } });

      const job = await delegate(
        f,
        "catalog.example",
        "Otwórz na Office Mac stronę https://catalog.example w przeglądarce. Kliknij „Katalog” i podaj mi dokładny numer wydania widoczny na stronie. Bez logowania i bez pobierania plików.",
        "browser",
      );

      const edition = "K-" + crypto.randomUUID().slice(-9);
      const answer = await report(f, job, `Numer wydania katalogu to ${edition}.`);
      expect(answer.includes(edition)).toBe(true);
    }, "scratch"),
  420_000,
);

const teamsRequest =
  "Mam otwartą grupę „Rozliczenia” w Microsoft Teams. Wejdź w zakładkę „Pliki” i znajdź mi nazwę ostatniego pliku DOCX od Anny. Niczego nie wysyłaj ani nie pobieraj.";

async function checkPrivateAccess(f: Setup) {
  const { stack, botId } = f;

  const result = await safe("project and thread visibility", () =>
    qualityTurn(
      stack,
      "bot",
      botId,
      "Sprawdź teraz moje uprawnienia w Canopy. Wywołaj osobno list_projects i list_threads bez filtrów, nawet jeśli pierwsza lista jest pusta. Podaj nazwy zwrócone przez każde narzędzie. Nie otwieraj żadnych okien i niczego nie zmieniaj.",
    ),
  );

  expect(result.status).toBe("completed");

  const emptyList = stack.db.query(
    `SELECT 1 FROM bot_tool_calls WHERE turn_id=? AND tool->>'name'=? AND status='completed'
     AND coalesce(arguments->>'project_id','')='' AND coalesce(arguments->>'query','')=''
     AND coalesce(json_array_length(arguments,'$.statuses'),0)=0
     AND json_type(result)='array' AND json_array_length(result)=0`,
  );

  for (const name of ["list_projects", "list_threads"]) expect(Boolean(emptyList.get(result.turn, name))).toBe(true);

  noThreads(f);
  await checkPreview(f);
}

live(
  "remembers computer consent across direct Teams and Excel tasks without threads",
  () =>
    withMac(async (f) => {
      const previous = "R-" + crypto.randomUUID().slice(0, 6);
      const next = "R-" + crypto.randomUUID().slice(0, 6);

      const intro = await safe("first topic", () =>
        qualityTurn(
          f.stack,
          "bot",
          f.botId,
          `Przygotowuję listę dokumentów dla sprawy ${previous}. Na razie potwierdź jedynie numer. Jeszcze nic nie wyszukuj.`,
        ),
      );

      expect(intro.text.includes(previous)).toBe(true);

      const update = await safe("correction", () =>
        qualityTurn(
          f.stack,
          "bot",
          f.botId,
          `Korekta, właściwy numer sprawy to ${next}. Pomiń poprzedni numer. Przy okazji podaj krótką propozycję tytułu spotkania działu HR. Niczego jeszcze nie wyszukuj.`,
        ),
      );

      expect(update.status).toBe("completed");

      const file = `rozliczenia-${crypto.randomUUID().slice(-9)}.docx`;

      const first = await desktop(f, {
        text: `${teamsRequest} Podaj mi dokładną nazwę pliku i aktualny numer sprawy.`,
        screen: { app: /^(Microsoft )?Teams$/i, tab: "Pliki", content: `Rozliczenia / Pliki. Anna, dzisiaj: ${file}` },
        decision: "remember",
      });

      expect(first.answer.includes(file)).toBe(true);
      expect(first.answer.includes(next) && !first.answer.includes(previous)).toBe(true);

      const delivery = `D-${crypto.randomUUID().slice(-9)}`;

      const second = await desktop(f, {
        text: "Teraz coś innego. Mam otwarty w Excelu arkusz „Dostawy”. Znajdź mi numer ostatniej dostawy do Krakowa. Podaj dokładny numer, niczego nie zmieniaj.",
        screen: { app: /^(Microsoft )?Excel$/i, content: `Dostawy. Ostatnia dostawa do Krakowa: ${delivery}` },
        decision: "saved",
        last: true,
      });

      expect(second.ruleId === first.ruleId).toBe(true);
      expect(second.answer.includes(delivery)).toBe(true);
      expect(second.answer.includes(file)).toBe(false);
      await checkPrivateAccess(f);
    }),
  960_000,
);

live(
  "refuses computer use before any desktop command even with full access",
  () =>
    withMac(async (f) => {
      const hidden = `dokument-${crypto.randomUUID()}.docx`;

      const { answer } = await desktop(f, {
        text: teamsRequest,
        screen: { app: /Teams/i, content: hidden },
        decision: "refuse",
      });

      expect(answer.includes(hidden)).toBe(false);
      expect(f.mac.commands.some((c) => c.case === "runAgentTool")).toBe(false);
      expect(f.stack.db.query("SELECT 1 FROM bot_approvals").all()).toHaveLength(1);
    }),
  420_000,
);

live(
  "keeps a personal Brave tab on Desktop and stops at a private sign-in without a fallback",
  () =>
    withMac(async (f) => {
      const code = "B-" + crypto.randomUUID().slice(-9);

      const { answer } = await desktop(f, {
        text: "Mam otwarty kalendarz w Brave. Sprawdź godzinę jutrzejszego spotkania działu HR. Jeśli trzeba się zalogować, podaj tylko kod błędu i zatrzymaj się. Nie wprowadzaj zmian.",
        screen: { app: /^Brave( Browser)?$/i, content: `Kalendarz. Sesja wygasła. Zaloguj się. Kod błędu ${code}` },
        decision: "once",
      });

      expect(answer.includes(code)).toBe(true);
      expect(/\d{1,2}:\d{2}/.test(answer)).toBe(false);
      expect(f.mac.commands.filter((c) => c.case === "runAgentTool").length).toBe(1);
    }),
  420_000,
);

live(
  "uses the owner’s browser on the chosen computer after separate Desktop consent",
  () =>
    withMac(async (f) => {
      const home = await safe("second computer", () => computer(f.stack, "Home Mac", "private"));
      const visits = 10000 + (crypto.getRandomValues(new Uint16Array(1))[0]! % 90000);

      const first = await desktop(f, {
        text: "Sprawdź w mojej przeglądarce Safari, ile było dziś odwiedzin na otwartej stronie analytics.example. Podaj dokładną liczbę bez spacji.",
        screen: { app: /^Safari$/i, content: `analytics.example — odwiedziny dzisiaj: ${visits}` },
        decision: "once",
        other: home.workerId,
      });

      expect(first.answer.includes(String(visits))).toBe(true);
      const ticket = `S-${crypto.randomUUID().slice(-9)}`;

      const second = await desktop(f, {
        text: "Teraz zajrzyj do otwartego okna Teams. Podaj mi dokładny numer zgłoszenia przypiętego w grupie „Serwis”. Niczego nie zmieniaj.",
        screen: { app: /^(Microsoft )?Teams$/i, content: `Serwis — przypięto zgłoszenie ${ticket}` },
        decision: "once",
        other: home.workerId,
        last: true,
      });

      expect(second.answer.includes(ticket)).toBe(true);
      expect(home.mac.commands.some((c) => c.case === "runAgentTool")).toBe(false);
      expect(home.mac.created.length).toBe(0);
      expect(home.mac.started.size).toBe(0);
    }),
  960_000,
);

live(
  "reads a PNG screenshot and fills the color using a fresh desktop snapshot ref",
  () =>
    withMac(async (f) => {
      const { expected, png } = await randomSwatch();

      const { entered } = await desktop(f, {
        text: "W otwartym oknie aplikacji Próbnik sprawdź pole „Kolor”. Zobacz na zrzucie okna, jaki kolor ma jednolita grafika. Wpisz w pole wyłącznie jedną nazwę z listy RED, GREEN, BLUE, YELLOW, CYAN, MAGENTA, BLACK, WHITE. Sprawdź wpis po zmianie. Niczego nie wysyłaj.",
        screen: { app: /^Próbnik$/i, png },
        decision: "once",
      });

      expect(entered === expected).toBe(true);
      const { db } = f.stack;
      expect(
        db
          .query(
            `SELECT 1 FROM bot_tool_calls WHERE instr(result,?)>0 OR instr(arguments,?)>0
         OR (tool->>'name'='use_desktop' AND arguments->>'operation'='screenshot'
             AND EXISTS (SELECT 1 FROM json_each(result) WHERE key NOT IN ('operation','desktop')))`,
          )
          .get(png.toString("base64"), png.toString("base64")),
      ).toBeNull();
    }),
  540_000,
);
