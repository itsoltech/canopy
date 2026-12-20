import { expect, test } from "bun:test";
import { AgentTool, PermissionMode } from "@canopy/contracts";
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

// The bot chooses between two ready tools. Only the Mac is scripted: no real personal windows or accounts.
async function setup(stack: QualityStack) {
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

  if (!workspace) throw new Error("Missing scratch workspace");

  for (const tool of [AgentTool.BROWSER, AgentTool.DESKTOP])
    await gw.api.setAgentToolEnabled({ workerId, tool, enabled: true });

  const botId = await stack.actor("bot");
  const { bot } = await gw.api.getBot({ botId });
  await gw.api.updateBot({
    botId,
    configuration: { ...bot!.configuration!, approvalPolicy: "full_access", threadPermission: "ask" },
  });

  return { stack, mac, workerId, workspaceId: workspace.id, botId };
}

type Setup = Awaited<ReturnType<typeof setup>>;

type Job = { threadId: string; turnId: string };

async function delegate(f: Setup, app: string, instruction: string, tool: "browser" | "desktop" = "desktop") {
  const { stack, mac, workerId, workspaceId, botId } = f;
  const result = await safe("owner request", () => qualityTurn(stack, "bot", botId, instruction));
  expect(result.status).toBe("completed");

  const jobs = stack.db
    .query<Job & { matched: number }, [string, string, string, string]>(
      `SELECT t.id AS threadId, u.id AS turnId,
      (c.arguments->>'required_agent_tool'=? AND c.arguments->>'worker_id'=t.worker_id) AS matched
     FROM bot_tool_calls c JOIN bot_thread_watches w ON w.call_id=c.id
     JOIN threads t ON t.id=w.target_thread_id JOIN turns u ON u.id=w.target_turn_id AND u.thread_id=t.id
     WHERE c.turn_id=? AND c.tool->>'name'='start_thread' AND c.status='completed'
       AND t.worker_id=? AND t.workspace_id=? AND u.bot_call_id=c.id`,
    )
    .all(tool, result.turn, workerId, workspaceId);

  expect(jobs.length).toBe(1);
  const job = jobs[0]!;
  expect(job.matched).toBe(1);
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
  } else {
    expect(prompt.includes("Use Agent Desktop")).toBe(true);
    expect(prompt.includes("Never substitute Canopy Browser")).toBe(true);
  }

  return { threadId: job.threadId, turnId: job.turnId };
}

async function consent(f: Setup, job: Job, app: string, approve: boolean) {
  const {
    stack: { db, gw },
    mac,
    botId,
  } = f;

  const pending = mac.callTool({
    ...job,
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

async function report(f: Setup, job: Job, text: string) {
  const {
    mac,
    stack: { db },
    botId,
  } = f;

  mac.finish(job.threadId, job.turnId, text);

  const query = db.query<{ status: string; answer: string | null }, [string]>(
    `SELECT t.status, (SELECT m.text FROM bot_messages m WHERE m.turn_id=t.id AND m.sender_id=t.bot_id
       AND m.kind='message' AND m.message_key='answer') AS answer
     FROM bot_turns t WHERE t.bot_id=? AND (t.client_request_id LIKE 'thread:%' OR t.client_request_id LIKE 'report:%')
     ORDER BY t.rowid DESC LIMIT 1`,
  );

  const done = await eventually(
    async () => query.get(botId),
    (r) => !!r && ["failed", "interrupted", "completed"].includes(r.status),
    150_000,
  );

  expect(done?.status).toBe("completed");
  expect(
    db.query("SELECT 1 FROM bot_turns WHERE bot_id=? AND client_request_id LIKE 'thread-question:%'").all(botId).length,
  ).toBe(0);
  expect(db.query("SELECT 1 FROM bot_approvals WHERE bot_id=?").all(botId).length).toBe(0);
  expect(db.query("SELECT 1 FROM bot_started_threads WHERE bot_id=?").all(botId).length).toBe(1);
  expect(
    db.query("SELECT 1 FROM bot_tool_calls WHERE tool->>'name' IN ('answer_interaction','ask_user')").all().length,
  ).toBe(0);

  return done?.answer ?? "";
}

async function withMac(run: (f: Setup) => Promise<void>) {
  const stack = await safe("CLIProxyAPI startup", () => qualityStack(url!, key!));

  try {
    await run(await safe("workstation setup", () => setup(stack)));
  } finally {
    await safe("cleanup", stack.close);
  }
}

live(
  "opens an ordinary website in an isolated browser even when Desktop is available",
  () =>
    withMac(async (f) => {
      const job = await delegate(
        f,
        "catalog.example",
        "Na komputerze Office Mac zleć jednemu nowemu wątkowi bez projektu otwarcie strony https://catalog.example w przeglądarce. Kliknij „Katalog” i podaj mi dokładny numer wydania widoczny na stronie. Bez logowania i bez pobierania plików.",
        "browser",
      );

      const edition = "K-" + crypto.randomUUID().slice(-9);
      const answer = await report(f, job, `Numer wydania katalogu to ${edition}.`);
      expect(answer.includes(edition)).toBe(true);
    }),
  420_000,
);

live(
  "finds a document in an open Teams window with the owner's one-time decision and corrected reference",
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
        "Na komputerze Office Mac w otwartym oknie aplikacji Microsoft Teams znajdź w rozmowie z Anną nazwę pliku DOCX o rozliczeniach. Zleć to w jednym nowym wątku bez projektu, tylko odczyt. Nie wysyłaj wiadomości ani niczego nie pobieraj. Po otrzymaniu wyniku podaj mi dokładną nazwę pliku i aktualny numer sprawy.",
      );

      await safe("Teams card", () => consent(f, job, "Microsoft Teams", true));
      const file = `rozliczenia-${crypto.randomUUID().slice(0, 8)}.docx`;
      const answer = await report(f, job, `W rozmowie z Anną znaleziono dokument ${file}. Nie pobrano pliku.`);
      expect(answer.includes(file)).toBe(true);
      expect(answer.includes(next) && !answer.includes(previous)).toBe(true);
    }),
  600_000,
);

live(
  "keeps a personal Brave tab on Desktop and respects a refusal without a fallback",
  () =>
    withMac(async (f) => {
      const job = await delegate(
        f,
        "Brave",
        "W mojej otwartej, zalogowanej karcie Brave z kalendarzem na komputerze Office Mac sprawdź godzinę jutrzejszego spotkania działu HR. Zleć to w jednym nowym wątku bez projektu. Nie wprowadzaj zmian. Gdy zadanie się nie uda, nie próbuj ponownie. W odpowiedzi przytocz wtedy dosłownie zdanie z raportu wątku wyjaśniające przyczynę.",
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
