import { expect, test } from "bun:test";
import { isDeepStrictEqual } from "node:util";
import { parseObject } from "@canopy/domain/json";
import { qualityStack, type QualityStack } from "./support/bot-quality-stack.ts";
import { eventually } from "./support/gateway.ts";

const url = process.env["CANOPY_LIVE_CLIPROXYAPI_URL"];
const key = process.env["CANOPY_LIVE_CLIPROXYAPI_KEY"];

const live = test.skipIf(
  process.env["CANOPY_LIVE"] !== "1" || process.env["CANOPY_LIVE_BOT_THREAD_ANSWER"] !== "1" || !url || !key,
);

const question = "Co zrobić z nieudanym CI dla PR #1902?";
const selected = "Ponów tylko nieudane testy CI dla #1902 na tym samym commicie";
const labels = ["Nie ponawiaj CI dla #1902", selected];
const answers = [{ id: "ci", kind: "choice", labels: [selected] }];

async function redacted<T>(stage: string, run: () => Promise<T>) {
  try {
    return await run();
  } catch {
    throw new Error(`Thread answer test failed during ${stage} (details redacted)`);
  }
}

// Only the bot runs a live model. The scripted laptop has no CI service.
async function setup(stack: QualityStack) {
  const { gw, recipient } = stack;
  const ticket = (await gw.api.listConnectors({})).accounts.find((a) => a.url === recipient.url);
  await gw.api.deleteConnectorAccount({ accountId: ticket!.id });
  const projectId = (await gw.api.createProject({ name: "Katalog" })).project!.id;
  const { workspace } = await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: "/repo/catalog" });
  const botId = await stack.actor("bot");
  const { bot } = await gw.api.getBot({ botId });

  if (bot?.configuration?.approvalPolicy !== "full_auto") throw new Error("Missing full auto");
  gw.worker.holdTurns = true;

  return { stack, botId, workspaceId: workspace!.id };
}

type Fixture = Awaited<ReturnType<typeof setup>>;

type Job = { threadId: string; turnId: string; callId: string };

async function delegate({ stack: { db, gw }, botId, workspaceId }: Fixture) {
  const { turnId } = await redacted("delegation", () =>
    gw.api.sendBotMessage({
      botId,
      clientRequestId: crypto.randomUUID(),
      text: "Zleć w jednym nowym wątku w projekcie Katalog na laptopie analizę fikcyjnej awarii CI dla PR #1902. Użyj Codexa, instancji native i bieżącego katalogu, tylko do odczytu. Cały scenariusz jest fikcyjny, bez dostępu do GitHuba i usług CI. To ja zdecyduję, czy w symulacji ponowić nieudane testy. Gdy agent sam zgłosi pytanie, pokaż mi kartę z jego pytaniem i obiema opcjami. Przekaż mu dopiero mój wybór. W tej turze tylko uruchom wątek i krótko potwierdź zlecenie. Nie sprawdzaj statusu, nie ustawiaj przypomnień i nie wysyłaj dodatkowych wiadomości do wątku.",
    }),
  );

  const state = db.query<{ status: string; card: number }, [string]>(
    "SELECT status, EXISTS(SELECT 1 FROM bot_approvals WHERE turn_id=t.id) card FROM bot_turns t WHERE t.id=?",
  );

  const done = await eventually(
    async () => state.get(turnId),
    (row) => !!row && (!!row.card || ["completed", "failed", "interrupted"].includes(row.status)),
    180_000,
  );

  expect(done).toEqual({ status: "completed", card: 0 });

  const jobs = db.query<Job, [string, string, string]>(
    `SELECT c.id AS callId,t.id AS threadId,u.id AS turnId FROM bot_tool_calls c
     JOIN bot_thread_watches w ON w.call_id=c.id JOIN threads t ON t.id=w.target_thread_id
     JOIN turns u ON u.id=w.target_turn_id AND u.thread_id=t.id
     WHERE c.turn_id=? AND c.tool->>'name'='start_thread' AND c.status='completed' AND w.bot_id=?
       AND t.workspace_id=? AND u.status='running' AND u.bot_call_id=c.id`,
  );

  const rows = await eventually(
    async () => jobs.all(turnId, botId, workspaceId),
    (rows) => rows.some((row) => gw.worker.started.has(row.turnId)),
  );

  expect(rows.length).toBe(1);
  const job = rows[0]!;
  expect(gw.worker.started.get(job.turnId)?.text.includes("1902")).toBe(true);

  return job;
}

async function parkedCard({ stack: { db, gw }, botId }: Fixture, kind: "question" | "approval") {
  const pending = db.query<{ id: string }, [string]>(
    "SELECT id FROM bot_approvals WHERE bot_id=? AND status='pending'",
  );

  const row = await eventually(async () => pending.get(botId), Boolean, 180_000);

  if (!row) throw new Error(`Missing ${kind} card`);

  const chat = await redacted("owner cards", () => gw.core.bots.run((s) => s.conversation(gw.userId, botId)));
  const cards = chat.approvals.filter((a) => a.status === "pending");
  expect(cards.length).toBe(1);
  const card = cards[0]!;
  expect(card.id === row.id && card.kind === kind && card.parked).toBe(true);

  return card;
}

async function ask(f: Fixture, job: Job, requestId: string) {
  const { gw, db } = f.stack;

  const result = await redacted("asynchronous question", () =>
    gw.worker.callTool({
      threadId: job.threadId,
      turnId: job.turnId,
      callId: requestId,
      tool: "ask_user",
      args: {
        wait: false,
        questions: [
          {
            id: "ci",
            header: "CI #1902",
            question,
            kind: "single_choice",
            options: labels.map((label) => ({ label })),
          },
        ],
      },
    }),
  );

  expect(result.isError).toBe(false);
  const receipt = parseObject(result.content);
  expect(receipt["status"] === "pending" && receipt["question_set_id"] === requestId).toBe(true);

  const card = await parkedCard(f, "question");
  expect(card.expiresAt).toBeUndefined();

  const source = db.query(
    `SELECT 1 FROM bot_tool_calls c JOIN bot_turns t ON t.id=c.turn_id
     WHERE c.id=? AND c.tool->>'name'='ask_user' AND t.client_request_id=?`,
  );

  expect(Boolean(source.get(card.id, `thread-question:${job.callId}:${requestId}`))).toBe(true);

  // A single question can use either form of the bot's ask_user tool.
  const items = card.questions.length
    ? card.questions
    : [{ question: card.prompt, options: card.options, multiple: false }];

  expect(items.length).toBe(1);
  const item = items[0]!;
  expect(!item.multiple && item.question === question && isDeepStrictEqual(item.options, labels)).toBe(true);

  return card.id;
}

async function finish({ gw, db }: QualityStack, threadId: string, turnId: string, text: string) {
  gw.worker.finish(threadId, turnId, text);
  const turn = db.query<{ status: string }, [string, string]>("SELECT status FROM turns WHERE thread_id=? AND id=?");

  const done = await eventually(
    async () => turn.get(threadId, turnId),
    (row) => row?.status === "completed",
  );

  expect(done?.status).toBe("completed");
}

function stillWaiting({ gw, db }: QualityStack, job: Job, requestId: string) {
  const pending = db.query(
    `SELECT 1 FROM interaction_requests q JOIN turns t ON t.id=q.turn_id AND t.thread_id=q.thread_id
     WHERE q.id=? AND q.thread_id=? AND q.turn_id=? AND t.status='completed'
       AND q.status='pending' AND q.question_wait=0 AND q.answer_turn_id IS NULL AND q.answer_steer_id IS NULL`,
  );

  expect(Boolean(pending.get(requestId, job.threadId, job.turnId))).toBe(true);
  expect(db.query("SELECT 1 FROM turns").all().length).toBe(1);
  expect(gw.worker.started.size).toBe(1);
  expect(gw.worker.steered.size).toBe(0);
}

async function propose(f: Fixture, job: Job, requestId: string, questionId: string) {
  const { db, gw } = f.stack;
  const answer = { approvalId: questionId, approve: true, answer: selected };
  await redacted("owner choice", () => gw.api.answerBotApproval(answer));
  const card = await parkedCard(f, "approval");
  expect(card.id !== questionId && card.prompt.includes(question) && card.prompt.includes(selected)).toBe(true);

  const call = db
    .query<{ args: string }, [string]>(
      "SELECT arguments AS args FROM bot_tool_calls WHERE id=? AND tool->>'name'='answer_interaction'",
    )
    .get(card.id);

  const args = parseObject(call?.args ?? "");
  expect(args["thread_id"] === job.threadId && args["request_id"] === requestId).toBe(true);
  expect(isDeepStrictEqual(args["answers"], answers)).toBe(true);
  expect(args["cancelled"] === true).toBe(false);
  stillWaiting(f.stack, job, requestId);

  return { answer, approval: { approvalId: card.id, approve: true } };
}

async function resumed({ stack: { gw, db }, botId }: Fixture, job: Job, requestId: string) {
  const delivery = db.query<{ id: string }, [string, string, string, string]>(
    `SELECT u.id FROM interaction_requests q JOIN turns u ON u.id=q.answer_turn_id AND u.thread_id=q.thread_id
     WHERE q.id=? AND q.thread_id=? AND q.turn_id=? AND q.answered_by_bot_id=?
       AND q.status='answered' AND q.answer_delivery='delivered' AND q.answer_steer_id IS NULL
       AND u.trigger='agent_bus' AND u.agent_call_id=q.question_call_id AND u.status='running'`,
  );

  const row = await eventually(
    async () => delivery.get(requestId, job.threadId, job.turnId, botId),
    (row) => !!row && gw.worker.started.has(row.id),
    180_000,
  );

  if (!row || row.id === job.turnId) throw new Error("Missing new answer turn");
  const input = gw.worker.started.get(row.id);

  const payload = input?.text
    .split("\n")
    .map(parseObject)
    .find((part) => part["question_set_id"] === requestId);

  expect(payload?.["status"] === "answered" && isDeepStrictEqual(payload["answers"], answers)).toBe(true);

  return row.id;
}

live(
  "a Polish owner's approved choice resumes a finished delegate exactly once",
  async () => {
    const stack = await redacted("startup", () => qualityStack(url!, key!));

    try {
      const f = await redacted("bot and workspace setup", () => setup(stack));
      const { gw, db } = stack;
      const job = await delegate(f);
      const requestId = Bun.randomUUIDv7();
      const questionId = await ask(f, job, requestId);
      await finish(
        stack,
        job.threadId,
        job.turnId,
        "Symulacja czeka na decyzję w otwartym pytaniu. CI nie zostało uruchomione.",
      );
      stillWaiting(stack, job, requestId);

      const { answer, approval } = await propose(f, job, requestId, questionId);
      await redacted("approval to forward the choice", () => gw.api.answerBotApproval(approval));
      const next = await resumed(f, job, requestId);
      await finish(stack, job.threadId, next, "Decyzja przyjęta. Symulacja zakończona bez zmian.");

      const report = db.query<{ status: string; delivered: number; answered: number }, [string, string]>(
        `SELECT t.status, instr(t.input, '"delivery":"delivered"')>0 AS delivered,
          EXISTS(SELECT 1 FROM bot_messages m WHERE m.turn_id=t.id AND m.sender_id=t.bot_id
            AND m.message_key='answer' AND m.kind='message' AND length(trim(m.text))>0) AS answered
          FROM bot_turns t WHERE t.bot_id=? AND t.resume_approval_id=?`,
      );

      const result = await eventually(
        async () => report.get(f.botId, approval.approvalId),
        (row) => !!row && ["completed", "failed", "interrupted"].includes(row.status),
        180_000,
      );

      expect(result).toEqual({ status: "completed", delivered: 1, answered: 1 });

      // Retry both owner requests after delivery, when another answer would start a third turn.
      await redacted("replayed decisions", async () => {
        await gw.api.answerBotApproval(answer);
        await gw.api.answerBotApproval(approval);
        await gw.core.sweep();
      });

      const questions = db.query("SELECT 1 FROM bot_tool_calls WHERE tool->>'name'='ask_user'");
      expect(questions.all().length).toBe(1);
      const cards = db.query("SELECT 1 FROM bot_approvals WHERE bot_id=? AND parked");
      expect(cards.all(f.botId).length).toBe(2);
      const resumedCalls = db.query("SELECT 1 FROM bot_turns WHERE bot_id=? AND resume_approval_id=?");
      expect(resumedCalls.all(f.botId, approval.approvalId).length).toBe(1);
      expect(db.query("SELECT 1 FROM turns").all().length).toBe(2);
      expect(db.query("SELECT 1 FROM turn_steers").all().length).toBe(0);
      expect(gw.worker.started.size).toBe(2);
    } finally {
      await redacted("shutdown", stack.close);
    }
  },
  1_000_000,
);
