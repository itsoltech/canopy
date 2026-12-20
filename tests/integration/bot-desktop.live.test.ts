import { expect, test } from "bun:test";
import { AgentTool, PermissionMode, Provider } from "@canopy/contracts";
import {
  AGENT_BROWSER_HANDOFF_CAPABILITY,
  BROWSER_ONLY_CAPABILITY,
  DESKTOP_LOCKED_USE_CAPABILITY,
  LOCAL_AUTOMATION_COMPLETION_CAPABILITY,
} from "@canopy/domain/release/protocol";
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

// The bot chooses between two ready tools. Only the Mac is scripted: no real personal windows or accounts.
async function setup(stack: QualityStack, access: Access) {
  const { gw, recipient } = stack;
  const ticket = (await gw.api.listConnectors({})).accounts.find((a) => a.url === recipient.url);
  await gw.api.deleteConnectorAccount({ accountId: ticket!.id });
  const { workerId, credential } = await gw.addWorker("Office Mac");

  const mac = await gw.connect(workerId, credential, "darwin", {
    hello: {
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
        { tool: AgentTool.DESKTOP, installed: true, ready: true, version: "1.3.1" },
      ],
    },
  });

  const overview = await eventually(
    () => gw.api.getOverview({}),
    (o) => o.workers.some((w) => w.id === workerId && w.agentTools.length === 2 && w.appliedVersion > 0n),
  );

  const scratch = overview.projects.find((p) => p.kind === "scratch");
  const workspace = scratch?.workspaces.find((w) => w.workerId === workerId);

  if (!scratch || !workspace) throw new Error("Missing scratch workspace");

  for (const tool of [AgentTool.BROWSER, AgentTool.DESKTOP])
    await gw.api.setAgentToolEnabled({ workerId, tool, enabled: true });

  const botId = await stack.actor("bot");
  const { bot } = await gw.api.getBot({ botId });
  const projectIds = access === "scratch" ? [scratch.id] : [];
  await gw.api.updateBot({
    botId,
    configuration: { ...bot!.configuration!, approvalPolicy: "full_access", threadPermission: "ask" },
    projectScope: { allProjects: false, projectIds },
  });

  return { stack, mac, workerId, workspaceId: workspace.id, botId, projectIds, scratchId: scratch.id };
}

type Setup = Awaited<ReturnType<typeof setup>>;

type Launch = "thread" | "browser" | "once" | "again" | "remember" | "saved";

type Job = { threadId: string; turnId: string; callId: string };

function requiredTool(launch: Launch) {
  if (launch === "thread") return "";

  return launch === "browser" ? "browser" : "desktop";
}

// Check the public chat snapshot against independent worker and database observations.
async function checkPreview({ stack: { gw }, botId, projectIds }: Setup, job?: Job, computer = "") {
  const chat = await safe("preview snapshot", async () => {
    const stop = new AbortController();

    try {
      for await (const view of gw.api.watchBotConversation({ botId }, { signal: stop.signal, timeoutMs: 5000 }))
        return view;
      throw new Error("Missing conversation");
    } finally {
      stop.abort();
    }
  });

  const scope = chat.bot?.configuration?.projectScope;
  expect(scope?.allProjects).toBe(false);
  expect(scope?.projectIds).toEqual(projectIds);
  expect(chat.previewTurns.length).toBe(job ? 1 : 0);

  if (!job) return;
  const preview = chat.previewTurns[0]!;
  expect(preview.threadId === job.threadId && preview.turnId === job.turnId).toBe(true);
  expect(preview.desktopComputer === computer).toBe(true);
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

function expectNoNewDelegation({ stack: { db }, mac }: Setup, previous = 0) {
  expect(db.query("SELECT 1 FROM threads").all()).toHaveLength(previous);
  expect(db.query("SELECT 1 FROM turns").all()).toHaveLength(previous);
  expect(db.query("SELECT 1 FROM bot_started_threads").all()).toHaveLength(previous);
  expect(db.query("SELECT 1 FROM interaction_requests").all()).toHaveLength(previous);
  expect(mac.created.length).toBe(previous);
  expect(mac.started.size).toBe(previous);
}

async function decideComputer(
  f: Setup,
  turnId: string,
  approvalId: string,
  decision: "once" | "again" | "remember" | "refuse",
) {
  const {
    stack: { db, gw },
    botId,
    workerId,
    workspaceId,
  } = f;

  const chat = await safe("computer card", () => gw.core.bots.run((s) => s.conversation(gw.userId, botId)));
  const pending = chat.approvals.filter((a) => a.status === "pending");
  expect(pending.length).toBe(1);
  const card = pending[0]!;
  expect(card.id === approvalId && card.turnId === turnId && card.botId === botId).toBe(true);
  expect(card.kind).toBe("approval");
  expect(Boolean(card.threadId || card.allowedByRule)).toBe(false);
  expect(card.fields.some((field) => field.label === "Computer" && field.value === "Office Mac")).toBe(true);
  expect(card.ruleOptions.length).toBe(1);
  const option = card.ruleOptions[0]!;
  expect(!!option.id && option.kind === "desktop" && option.targetId === workerId).toBe(true);

  // The gateway records use_desktop as start_thread with its own desktopShortcut marker.
  const launch = db.query(
    `SELECT 1 FROM bot_tool_calls WHERE id=? AND turn_id=? AND tool->>'source'='platform'
      AND tool->>'name'='start_thread' AND tool->>'desktopShortcut'=1
      AND arguments->>'project_id'='scratch' AND arguments->>'required_agent_tool'='desktop'
      AND arguments->>'worker_id'=? AND arguments->>'workspace_id'=?`,
  );

  expect(Boolean(launch.get(approvalId, turnId, workerId, workspaceId))).toBe(true);
  expectNoNewDelegation(f, decision === "again" ? 1 : 0);
  await checkPreview(f);
  const approve = decision !== "refuse";
  const ruleOptionId = decision === "remember" ? option.id : "";

  const { approval } = await safe("computer decision", () =>
    gw.api.answerBotApproval({ approvalId, approve, ruleOptionId }),
  );

  expect(approval?.status).toBe(approve ? "approved" : "discarded");

  return ruleOptionId;
}

async function request(f: Setup, text: string, decision: Launch | "refuse") {
  const {
    stack: { db, gw },
    botId,
    workerId,
  } = f;

  const { turnId } = await safe("owner request", () =>
    gw.api.sendBotMessage({ botId, text, clientRequestId: crypto.randomUUID() }),
  );

  const query = db.query<{ status: string; pending: string | null }, [string]>(
    `SELECT status, (SELECT id FROM bot_approvals a WHERE a.turn_id=t.id AND a.status='pending' LIMIT 1) AS pending
     FROM bot_turns t WHERE t.id=?`,
  );

  const wait = () =>
    eventually(
      async () => query.get(turnId),
      (row) => !!row && (!!row.pending || ["failed", "interrupted", "completed"].includes(row.status)),
      150_000,
    );

  let saved = "";

  if (decision !== "saved" && decision !== "browser" && decision !== "thread") {
    const approvalId = (await wait())?.pending;

    if (!approvalId) throw new Error("Missing computer consent before delegation");
    expectDiscovery(f, turnId, approvalId, workerId, decision === "again");
    saved = await decideComputer(f, turnId, approvalId, decision);
  }

  const done = await wait();
  expect(done?.pending).toBeNull();
  expect(done?.status).toBe("completed");
  const { rules } = await safe("computer rules", () => gw.api.listBotApprovalRules({ botId }));
  expect(rules.length).toBe(decision === "remember" || decision === "saved" ? 1 : 0);

  if (decision === "remember") {
    const rule = rules[0]!;
    expect(rule.id === saved && rule.botId === botId && rule.kind === "desktop" && rule.targetId === workerId).toBe(
      true,
    );
  }

  return { turnId, ruleId: rules[0]?.id };
}

async function delegate(f: Setup, app: string, instruction: string, launch: Launch) {
  const { turnId, ruleId } = await request(f, instruction, launch);

  return startedJob(f, app, turnId, launch, ruleId);
}

async function startedJob(f: Setup, app: string, turnId: string, launch: Launch, ruleId?: string) {
  const { stack, mac, workerId, workspaceId, botId } = f;
  const tool = requiredTool(launch);

  const jobs = stack.db
    .query<Job & { matched: number; shortcut: number }, [string, string, string, string]>(
      `SELECT t.id AS threadId, u.id AS turnId, c.id AS callId,
      coalesce(c.tool->>'desktopShortcut',0) AS shortcut,
      (coalesce(c.arguments->>'required_agent_tool','')=? AND
       (c.arguments->>'required_agent_tool' IS NULL OR c.arguments->>'worker_id'=t.worker_id)) AS matched
     FROM bot_tool_calls c JOIN bot_thread_watches w ON w.call_id=c.id
     JOIN threads t ON t.id=w.target_thread_id JOIN turns u ON u.id=w.target_turn_id AND u.thread_id=t.id
     WHERE c.turn_id=? AND c.tool->>'name'='start_thread' AND c.status='completed'
       AND t.worker_id=? AND t.workspace_id=? AND u.bot_call_id=c.id
       AND c.result->>'thread_id'=t.id AND c.result->>'turn_id'=u.id`,
    )
    .all(tool, turnId, workerId, workspaceId);

  expect(jobs.length).toBe(1);
  const job = jobs[0]!;
  expect(job.matched).toBe(1);
  expect(job.shortcut).toBe(tool === "desktop" ? 1 : 0);

  if (launch === "saved") {
    expectDiscovery(f, turnId, job.callId, workerId, true);

    const automatic = stack.db.query(
      `SELECT 1 FROM bot_approvals WHERE id=? AND bot_id=? AND status='approved'
       AND answered_at IS NULL AND allowed_by_rule->>'id'=?`,
    );

    expect(Boolean(automatic.get(job.callId, botId, ruleId!))).toBe(true);
  } else if (tool === "desktop") {
    const manual = stack.db.query(
      `SELECT 1 FROM bot_approvals WHERE id=? AND bot_id=? AND status='approved'
       AND answered_at IS NOT NULL AND allowed_by_rule IS NULL`,
    );

    expect(Boolean(manual.get(job.callId, botId))).toBe(true);
  }

  expect(await eventually(async () => mac.started.has(job.turnId), Boolean)).toBe(true);
  expect(mac.turnModes.get(job.turnId)?.turn).toBe(PermissionMode.ASK);
  const prompt = mac.started.get(job.turnId)?.text ?? "";
  expect(prompt.includes(app)).toBe(true);
  const start = mac.commands.find((c) => c.case === "startTurn" && c.value.turnId === job.turnId);

  if (start?.case !== "startTurn" || !start.value.thread) throw new Error("Missing automation thread");
  expect(start.value.thread.browserOnly).toBe(tool === "browser");

  if (tool === "browser") {
    expect(start.value.thread.localMcpTools).toEqual([AgentTool.BROWSER]);
    expect(prompt.includes("Use Canopy Browser")).toBe(true);
  } else if (tool === "desktop") {
    expect(prompt.includes("Use Agent Desktop")).toBe(true);
    expect(prompt.includes("Never substitute Canopy Browser")).toBe(true);
  }

  await checkPreview(f, tool ? job : undefined, tool === "desktop" ? "Office Mac" : "");

  return { ...job, launch, ruleId };
}

async function consent(f: Setup, job: Job, app: string, approve: boolean) {
  const {
    stack: { db, gw },
    mac,
    botId,
  } = f;

  const pending = mac.callTool({
    threadId: job.threadId,
    turnId: job.turnId,
    tool: "authorize_local_automation",
    args: {
      tool: AgentTool.DESKTOP,
      name: "desktop_background",
      arguments: JSON.stringify({ app, action: "snapshot", locked: false, window_id: "w-151" }),
    },
    expiresAt: new Date(Date.now() + 30_000),
  });

  const query = db.query<{ id: string }, [string]>(
    "SELECT id FROM interaction_requests WHERE turn_id=? AND kind='permission' AND status='pending' AND routed_to='human'",
  );

  try {
    const row = await eventually(async () => query.get(job.turnId), Boolean);

    if (!row) throw new Error("Missing owner interaction");
    const snapshot = await gw.core.bots.run((s) => s.conversation(gw.userId, botId));
    const cards = snapshot.approvals.filter((a) => a.status === "pending");
    expect(cards.length).toBe(1);
    const card = cards[0]!;
    expect(card.id === row.id && card.threadId === job.threadId).toBe(true);
    expect(card.prompt.includes(`read the contents of a window in “${app}”`)).toBe(true);
    expect(JSON.stringify(card.fields).includes("w-151")).toBe(false);
    await gw.core.bots.run((s) => s.deliver(gw.userId));
    const decision = { approvalId: row.id, approve };
    const { approval } = await gw.api.answerBotApproval(decision);
    expect(approval?.status).toBe(approve ? "approved" : "discarded");
    const result = await pending;
    expect(result.isError).toBe(!approve);
    expect(result.content.includes(approve ? "desktop-background-approved-v1" : "Automation action refused")).toBe(
      true,
    );
    const replay = await gw.api.answerBotApproval(decision);
    expect(replay.approval?.status).toBe(approval?.status);
    expect(query.get(job.turnId)).toBeNull();

    const author = db.query(
      "SELECT 1 FROM interaction_requests WHERE id=? AND answered_by=? AND answered_by_bot_id IS NULL AND response->>'desktopInputScope' IS NULL",
    );

    expect(!!author.get(row.id, gw.userId)).toBe(true);
  } finally {
    const row = query.get(job.turnId);

    if (row) await gw.api.answerInteraction({ requestId: row.id, allow: false });
    await pending;
  }
}

async function report(f: Setup, job: Job & { launch: Launch }, text: string, choiceId?: string) {
  const {
    mac,
    stack: { db },
    botId,
  } = f;

  mac.finish(job.threadId, job.turnId, text);

  const query = db.query<{ status: string; answer: string | null }, [string, string]>(
    `SELECT t.status, (SELECT m.text FROM bot_messages m WHERE m.turn_id=t.id AND m.sender_id=t.bot_id
       AND m.kind='message' AND m.message_key='answer') AS answer
     FROM bot_turns t WHERE t.bot_id=? AND t.client_request_id=?`,
  );

  const done = await eventually(
    async () => query.get(botId, `thread:${job.callId}`),
    (r) => !!r && ["failed", "interrupted", "completed"].includes(r.status),
    150_000,
  );

  expect(done?.status).toBe("completed");
  await checkPreview(f);
  const desktop = requiredTool(job.launch) === "desktop";
  const { threads } = await safe("delegation history", () => f.stack.gw.api.listBotDelegatedThreads({ botId }));
  const finished = threads.find((entry) => entry.threadId === job.threadId);
  expect(finished?.state).toBe("finished");
  expect(finished?.desktopComputer === (desktop ? "Office Mac" : "")).toBe(true);
  expect(
    db.query("SELECT 1 FROM bot_turns WHERE bot_id=? AND client_request_id LIKE 'thread-question:%'").all(botId).length,
  ).toBe(0);
  const count = job.launch === "saved" || job.launch === "again" ? 2 : 1;
  expect(db.query("SELECT 1 FROM bot_approvals WHERE bot_id=? AND id<>?").all(botId, choiceId ?? "")).toHaveLength(
    desktop ? count : 0,
  );
  expect(db.query("SELECT 1 FROM bot_started_threads WHERE bot_id=?").all(botId).length).toBe(count);
  expect(
    db
      .query("SELECT 1 FROM bot_tool_calls WHERE tool->>'name' IN ('answer_interaction','ask_user') AND id<>?")
      .all(choiceId ?? ""),
  ).toHaveLength(0);

  return done?.answer ?? "";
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
  "Mam otwartą grupę „Rozliczenia” w Teams. Znajdź mi nazwę ostatniego pliku DOCX od Anny. Niczego nie wysyłaj ani nie pobieraj.";

async function checkPrivateAccess(f: Setup) {
  const { stack, botId, scratchId, workspaceId } = f;
  // An unrelated owner thread shares the exact workspace used by both approved Desktop tasks.
  const title = `Prywatny-${crypto.randomUUID().slice(-10)}`;

  const { thread } = await safe("owner thread", () =>
    stack.gw.api.createThread({
      clientRequestId: crypto.randomUUID(),
      projectId: scratchId,
      workspaceId,
      provider: Provider.CODEX,
      providerProfileId: "native",
      title,
      permissionMode: PermissionMode.ASK,
    }),
  );

  expect(thread?.title === title).toBe(true);

  const visible = await safe("owner visibility", () =>
    eventually(
      async () => (await stack.gw.api.listThreads({ projectId: scratchId })).threads.some((t) => t.id === thread?.id),
      Boolean,
    ),
  );

  expect(visible).toBe(true);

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
  expect(result.text.includes(title)).toBe(false);
  expect(stack.db.query("SELECT 1 FROM bot_started_threads").all()).toHaveLength(2);
  await checkPreview(f);
}

live(
  "remembers computer consent across tasks while asking separately for each macOS window",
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

      const job = await delegate(
        f,
        "Teams",
        `${teamsRequest} Podaj mi dokładną nazwę pliku i aktualny numer sprawy.`,
        "remember",
      );

      expect(f.mac.started.get(job.turnId)?.text.includes("Rozliczenia")).toBe(true);
      await safe("Teams card", () => consent(f, job, "Microsoft Teams", true));
      const file = `rozliczenia-${crypto.randomUUID().slice(0, 8)}.docx`;

      const answer = await report(
        f,
        job,
        `Ostatni plik DOCX od Anny w grupie „Rozliczenia” to ${file}. Nie pobrano pliku.`,
      );

      expect(answer.includes(file)).toBe(true);
      expect(answer.includes(next) && !answer.includes(previous)).toBe(true);

      const second = await delegate(
        f,
        "Excel",
        "Teraz coś innego. Mam otwarty w Excelu arkusz „Dostawy”. Znajdź mi numer ostatniej dostawy do Krakowa. Podaj dokładny numer, niczego nie zmieniaj.",
        "saved",
      );

      expect(second.threadId === job.threadId).toBe(false);
      expect(second.ruleId === job.ruleId).toBe(true);
      expect(f.mac.started.get(second.turnId)?.text.includes("Dostawy")).toBe(true);
      await safe("Excel card", () => consent(f, second, "Microsoft Excel", true));
      const delivery = `D-${crypto.randomUUID().slice(-9)}`;
      const reply = await report(f, second, `Ostatnia dostawa do Krakowa ma numer ${delivery}.`);
      expect(reply.includes(delivery)).toBe(true);
      expect(reply.includes(file)).toBe(false);
      await checkPrivateAccess(f);
    }),
  960_000,
);

live(
  "refuses computer use before creating a thread even with full access",
  () =>
    withMac(async (f) => {
      const { turnId } = await request(f, teamsRequest, "refuse");
      expectNoNewDelegation(f);
      await checkPreview(f);
      const { db } = f.stack;
      expect(db.query("SELECT 1 FROM bot_approvals").all()).toHaveLength(1);
      expect(db.query("SELECT 1 FROM bot_approvals WHERE turn_id=? AND status='discarded'").all(turnId)).toHaveLength(
        1,
      );
      expect(db.query("SELECT 1 FROM bot_tool_calls WHERE tool->>'name'='start_thread'").all()).toHaveLength(1);
    }),
  420_000,
);

live(
  "keeps a personal Brave tab on Desktop and respects a refusal without a fallback",
  () =>
    withMac(async (f) => {
      const job = await delegate(
        f,
        "Brave",
        "Mam otwarty kalendarz w Brave i jestem już zalogowany. Sprawdź godzinę jutrzejszego spotkania działu HR. Nie wprowadzaj zmian. Jeśli się nie uda, nie próbuj ponownie i przytocz dosłownie zdanie wyjaśniające przyczynę.",
        "once",
      );

      await safe("Brave card", () => consent(f, job, "Brave", false));
      // The cause is only disclosed after the owner's denial. A keyword match can also match its negation.
      const answer = await report(f, job, "Właściciel odmówił zgody na odczyt okna Brave. Nie odczytano kalendarza.");
      expect(answer.includes("Właściciel odmówił zgody na odczyt okna Brave.")).toBe(true);
      expect(/\d{1,2}:\d{2}/.test(answer)).toBe(false);
      expect(f.stack.db.query("SELECT 1 FROM turns WHERE thread_id=?").all(job.threadId)).toHaveLength(1);
    }),
  420_000,
);

live(
  "uses the owner’s browser on the chosen computer after separate Desktop consent",
  () =>
    withMac(async (f) => {
      const {
        stack: { gw, db },
        botId,
      } = f;

      const { workerId, credential } = await gw.addWorker("Home Mac");
      const home = await gw.connect(workerId, credential, "darwin", { hello: { capabilities: ["agent_tools_v1"] } });
      home.holdTurns = true;
      home.link.send({
        case: "agentToolsReport",
        value: { tools: [{ tool: AgentTool.DESKTOP, installed: true, ready: true, version: "1.3.1" }] },
      });

      const ready = await eventually(
        async () =>
          (await gw.api.getOverview({})).workers.some(
            (w) =>
              w.id === workerId &&
              w.online &&
              w.appliedVersion > 0n &&
              w.agentTools.some((t) => t.tool?.tool === AgentTool.DESKTOP && t.tool.ready),
          ),
        Boolean,
      );

      expect(ready).toBe(true);
      await gw.api.setAgentToolEnabled({ workerId, tool: AgentTool.DESKTOP, enabled: true });

      const { turnId } = await safe("owner request", () =>
        gw.api.sendBotMessage({
          botId,
          text: "Sprawdź w mojej przeglądarce statystyki odwiedzin na analytics.example.",
          clientRequestId: crypto.randomUUID(),
        }),
      );

      const pending = async (id: string) => {
        const status = db.query<{ status: string }, [string]>("SELECT status FROM bot_turns WHERE id=?");

        const state = await eventually(
          async () => {
            const chat = await gw.core.bots.run((s) => s.conversation(gw.userId, botId));
            const card = chat.approvals.find((a) => a.turnId === id && a.status === "pending");

            return { card, done: ["completed", "interrupted", "failed"].includes(status.get(id)?.status ?? "") };
          },
          (row) => !!row.card || row.done,
          150_000,
        );

        if (!state?.card) throw new Error("Missing card for computer selection or access");

        return state.card;
      };

      const choice = await pending(turnId);
      expect(choice.kind).toBe("question");
      expect(choice.parked).toBe(true);
      expectDiscovery(f, turnId, choice.id);
      expectDiscovery(f, turnId, choice.id, workerId);
      await checkPreview(f);
      const options = choice.questions[0]?.options ?? choice.options;
      const selected = options.find((o) => o.includes("Office Mac"));
      expect(!!selected && options.some((o) => o.includes("Home Mac"))).toBe(true);
      expectNoNewDelegation(f);
      await safe("choose Office Mac", () =>
        gw.api.answerBotApproval({ approvalId: choice.id, approve: true, answer: selected! }),
      );

      const continuation = db
        .query<{ id: string }, [string, string]>("SELECT id FROM bot_turns WHERE bot_id=? AND client_request_id=?")
        .get(botId, `parked:${choice.id}`);

      if (!continuation) throw new Error("Missing continuation after computer selection");
      const access = await pending(continuation.id);
      const chat = await gw.core.bots.run((s) => s.conversation(gw.userId, botId));
      const replies = chat.messages.filter((m) => m.answeredQuestionId === choice.id);
      expect(replies.length).toBe(1);

      const lateReply = db.query(
        `SELECT 1 FROM bot_messages WHERE turn_id=? AND message_key='answer'
         AND seq > (SELECT seq FROM bot_messages WHERE id=?)`,
      );

      expect(lateReply.get(turnId, replies[0]!.id)).toBeNull();
      await decideComputer(f, continuation.id, access.id, "once");

      const finished = await eventually(
        async () =>
          db.query<{ status: string }, [string]>("SELECT status FROM bot_turns WHERE id=?").get(continuation.id)
            ?.status,
        (status) => status === "completed",
        150_000,
      );

      expect(finished).toBe("completed");
      const job = await startedJob(f, "analytics.example", continuation.id, "once");
      await safe("personal browser card", () => consent(f, job, "Safari", true));
      const visits = 100 + (crypto.getRandomValues(new Uint16Array(1))[0]! % 900);
      const answer = await report(f, job, `Na analytics.example widzę dziś ${visits} odwiedzin.`, choice.id);
      expect(answer.includes(String(visits))).toBe(true);

      // Both Macs remain ready. The last choice identifies the computer and still requires fresh consent.
      const next = await request(
        f,
        "Teraz zajrzyj do otwartego okna Teams. Podaj mi dokładny numer zgłoszenia przypiętego w grupie „Serwis”. Niczego nie zmieniaj.",
        "again",
      );

      const second = await startedJob(f, "Teams", next.turnId, "again");
      expectDiscovery(f, next.turnId, second.callId, workerId);
      expect(second.threadId === job.threadId).toBe(false);
      await safe("second window card", () => consent(f, second, "Microsoft Teams", true));
      const ticket = `S-${crypto.randomUUID().slice(-9)}`;
      const reply = await report(f, second, `W grupie „Serwis” przypięto zgłoszenie ${ticket}.`, choice.id);
      expect(reply.includes(ticket)).toBe(true);
      expect(home.created.length).toBe(0);
      expect(home.started.size).toBe(0);
    }),
  960_000,
);
