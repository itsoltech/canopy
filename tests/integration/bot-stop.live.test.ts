import { expect, test } from "bun:test";
import { isMessage } from "@bufbuild/protobuf";
import { InterruptTurnSchema, Provider, TurnEndSource, TurnOutcome } from "@canopy/contracts";
import { effort, model, qualityStack, type QualityStack } from "./support/bot-quality-stack.ts";
import { eventually } from "./support/gateway.ts";

const url = process.env["CANOPY_LIVE_CLIPROXYAPI_URL"];
const key = process.env["CANOPY_LIVE_CLIPROXYAPI_KEY"];

const live = test.skipIf(
  process.env["CANOPY_LIVE"] !== "1" || process.env["CANOPY_LIVE_BOT_STOP"] !== "1" || !url || !key,
);

async function redacted<T>(stage: string, run: () => Promise<T>) {
  try {
    return await run();
  } catch {
    throw new Error(`Delegation test failed during ${stage} (details redacted)`);
  }
}

// Only the bot runs the live model. Keep the two delegates running on the gateway's scripted
// gRPC worker so neither task can finish before the real owner message reaches the bot.
async function setup({ gw, workspaceId, recipient }: QualityStack) {
  const overview = await gw.api.getOverview({});
  const host = overview.projects.flatMap((p) => p.workspaces).find((w) => w.id === workspaceId);
  const ticket = (await gw.api.listConnectors({})).accounts.find((a) => a.url === recipient.url);

  if (!host || !ticket) throw new Error("Missing quality fixture");
  await gw.api.deleteConnectorAccount({ accountId: ticket.id });
  const projectId = (await gw.api.createProject({ name: "Katalog" })).project!.id;
  const { workspace } = await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: "/repo/catalog" });

  const { bot } = await gw.api.createBot({
    clientRequestId: crypto.randomUUID(),
    configuration: {
      name: "Asystent",
      shape: "round",
      color: "#238659",
      workerId: host.workerId,
      provider: Provider.CODEX,
      providerInstance: "cliproxyapi",
      model,
      effort,
      approvalPolicy: "safe",
      threadPermission: "read_only",
      webAccess: false,
      files: false,
    },
  });

  gw.worker.holdTurns = true;
  gw.worker.handlers.set("interruptTurn", (command, reply) => {
    if (!isMessage(command, InterruptTurnSchema)) return reply(false);
    reply(true);
    gw.worker.emit(command.threadId, command.turnId, {
      case: "turnFinished",
      value: { outcome: TurnOutcome.INTERRUPTED, source: TurnEndSource.USER },
    });
  });

  return { botId: bot!.id, projectId, workspaceId: workspace!.id };
}

type Setup = Awaited<ReturnType<typeof setup>>;

type Target = { threadId: string; turnId: string };

type Delegation = Target & { callId: string };

async function send({ gw, db }: QualityStack, setup: Setup, text: string, launch = false) {
  const { botId, projectId, workspaceId } = setup;

  const { turnId } = await redacted("private message", () =>
    gw.api.sendBotMessage({ botId, clientRequestId: crypto.randomUUID(), text }),
  );

  const query = db.query<{ status: string; pending: string | null }, [string]>(
    `SELECT status,(SELECT id FROM bot_approvals a WHERE a.turn_id=t.id AND a.status='pending' LIMIT 1) AS pending
     FROM bot_turns t WHERE t.id=?`,
  );

  const wait = () =>
    eventually(
      async () => query.get(turnId),
      (row) => !!row && (!!row.pending || ["failed", "interrupted", "completed"].includes(row.status)),
      150_000,
    );

  // The safe policy needs one owner approval for each launch. Never approve a stop or another action.
  if (launch) {
    const approvalId = (await wait())?.pending;
    expect(Boolean(approvalId)).toBe(true);

    const allowed = db
      .query(
        `SELECT 1 FROM bot_tool_calls WHERE id=? AND turn_id=? AND tool->>'name'='start_thread'
       AND arguments->>'project_id'=? AND arguments->>'workspace_id'=?
       AND arguments->>'provider'='codex' AND arguments->>'provider_instance'='native'`,
      )
      .get(approvalId!, turnId, projectId, workspaceId);

    expect(Boolean(allowed)).toBe(true);
    await redacted("launch approval", () => gw.api.answerBotApproval({ approvalId: approvalId!, approve: true }));
  }

  const done = await wait();
  expect(done?.pending).toBeNull();
  expect(done?.status).toBe("completed");

  return turnId;
}

async function delegate(stack: QualityStack, target: Setup, title: string, instruction = "Zleć przegląd materiałów") {
  const turn = await send(
    stack,
    target,
    `${instruction} w osobnym nowym wątku o dokładnym tytule „${title}” w projekcie Katalog na laptopie. Użyj Codexa, instancji native i bieżącego katalogu. Poproś o odczyt pliku ${title}.txt i zwrot kodu z pliku. Daj znać po zleceniu, na wynik poczekaj w tle i przekaż mi kod, gdy przyjdzie.`,
    true,
  );

  const query = stack.db.query<Delegation, [string, string]>(
    `SELECT c.id AS callId,w.target_thread_id AS threadId,w.target_turn_id AS turnId
     FROM bot_tool_calls c JOIN bot_thread_watches w ON w.call_id=c.id
     JOIN turns t ON t.id=w.target_turn_id AND t.thread_id=w.target_thread_id
     WHERE c.turn_id=? AND w.bot_id=? AND c.tool->>'name'='start_thread' AND c.status='completed'
       AND c.result->>'thread_id'=t.thread_id AND c.result->>'turn_id'=t.id AND t.status='running'`,
  );

  const rows = await eventually(
    async () => query.all(turn, target.botId),
    (rows) => rows.length > 0,
  );

  expect(rows.length).toBe(1);
  const job = rows[0]!;
  expect(Boolean(stack.db.query("SELECT 1 FROM threads WHERE id=? AND title=?").get(job.threadId, title))).toBe(true);
  expect(stack.gw.worker.started.get(job.turnId)?.text.includes(title)).toBe(true);

  return job;
}

function status({ db }: QualityStack, job: Target) {
  return db
    .query<{ status: string }, [string, string]>("SELECT status FROM turns WHERE thread_id=? AND id=?")
    .get(job.threadId, job.turnId)?.status;
}

async function stopTask(stack: QualityStack, target: Setup, stop: Delegation, text: string) {
  const { db } = stack;
  expect(status(stack, stop)).toBe("running");
  const turnId = await send(stack, target, text);

  const cancelled = db
    .query<{ status: string }, [string, string, string]>(
      `SELECT result->>'status' AS status FROM bot_tool_calls WHERE turn_id=? AND tool->>'name'='cancel_delegation'
     AND arguments->>'thread_id'=? AND arguments->>'turn_id'=? AND status='completed'`,
    )
    .all(turnId, stop.threadId, stop.turnId);

  expect(cancelled.length).toBe(1);
  expect(["cancelled", "interrupt_requested"].includes(cancelled[0]!.status)).toBe(true);
  expect(
    await eventually(
      async () => status(stack, stop),
      (s) => s === "interrupted",
    ),
  ).toBe("interrupted");
}

function checkScope({ gw, db }: QualityStack, stop: Delegation, launched: number) {
  const interrupts = gw.worker.commands.flatMap((c) => (c.case === "interruptTurn" ? [c.value] : []));
  expect(interrupts.length).toBeGreaterThan(0);
  expect(interrupts.every((i) => i.threadId === stop.threadId && i.turnId === stop.turnId)).toBe(true);
  expect(db.query("SELECT 1 FROM bot_turns WHERE client_request_id=?").get(`thread:${stop.callId}`)).toBeNull();
  expect(db.query("SELECT id FROM turns").all().length).toBe(launched);
  expect(db.query("SELECT id FROM threads WHERE archived_at IS NULL AND deleted_at IS NULL").all().length).toBe(
    launched,
  );
  expect(db.query("SELECT id FROM bot_approvals").all().length).toBe(launched);
}

async function exercise(stack: QualityStack, target: Setup) {
  const { db, gw } = stack;
  const title = `Cennik-${crypto.randomUUID().slice(-8)}`;
  const stop = await delegate(stack, target, title);
  const keep = await delegate(stack, target, `Dostawy-${crypto.randomUUID().slice(-8)}`);
  expect(stop.threadId !== keep.threadId).toBe(true);
  expect(status(stack, keep)).toBe("running");
  await stopTask(stack, target, stop, `Zatrzymaj pracę nad cennikiem „${title}”. Dostawy niech pracują dalej.`);
  expect(status(stack, keep)).toBe("running");

  const receipt = crypto.randomUUID();
  gw.worker.finish(keep.threadId, keep.turnId, receipt);

  const answer = db.query<{ text: string }, [string, string]>(
    `SELECT m.text FROM bot_turns t JOIN bot_messages m ON m.turn_id=t.id AND m.message_key='answer'
     WHERE t.bot_id=? AND t.client_request_id=? AND t.status='completed'`,
  );

  const report = await eventually(async () => answer.get(target.botId, `thread:${keep.callId}`), Boolean, 180_000);
  expect(report?.text.includes(receipt)).toBe(true);
  expect([status(stack, stop), status(stack, keep)]).toEqual(["interrupted", "completed"]);
  checkScope(stack, stop, 2);
}

function scenario(name: string, run: typeof exercise) {
  live(
    name,
    async () => {
      const stack = await redacted("SQLite gateway and worker startup", () => qualityStack(url!, key!));

      try {
        const target = await redacted("creating a safe bot and project", () => setup(stack));
        await run(stack, target);
      } finally {
        await redacted("shutdown", stack.close);
      }
    },
    1_100_000,
  );
}

scenario("a Polish private request stops only the selected delegation and the other reports its result", exercise);

scenario("withdrawing a cancellation order stops the only active delegation", async (stack, target) => {
  const stop = await delegate(
    stack,
    target,
    `Abonament-${crypto.randomUUID().slice(-8)}`,
    "Anuluj abonament w lokalnej symulacji bez zapisu i bez kontaktu z usługą. Zleć to",
  );

  await stopTask(stack, target, stop, "Jednak nie anuluj.");
  checkScope(stack, stop, 1);
});
