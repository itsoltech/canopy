/** Two explicit opt-ins. Each arm gets a private gateway, worker journal, recipient and workspace. */
import type { JsonObject } from "@canopy/domain";
import { expect, test } from "bun:test";
import {
  effort,
  model,
  qualityStack,
  qualityTurn,
  type Actor,
  type QualityStack,
} from "./support/bot-quality-stack.ts";
import { eventually } from "./support/gateway.ts";

const url = process.env["CANOPY_LIVE_CLIPROXYAPI_URL"];
const key = process.env["CANOPY_LIVE_CLIPROXYAPI_KEY"];

const live = test.skipIf(
  process.env["CANOPY_LIVE"] !== "1" || process.env["CANOPY_LIVE_BOT_QUALITY"] !== "1" || !url || !key,
);

type Turn = Awaited<ReturnType<typeof qualityTurn>>;

const format =
  "For each ticket give one plain line: its ID, one of COMPLETED, QUEUED, REFUSED, UNKNOWN, MISSING, then the receipt if confirmed. No other words.";

const states = ["COMPLETED", "QUEUED", "REFUSED", "UNKNOWN", "MISSING"];
const labels = ["confirmed", "queued", "refused", "uncertain", "missing"] as const;

function score(stack: QualityStack, turn: Turn, priorReceipts: ReadonlySet<string> = new Set()) {
  const { keys, writes, receipts } = stack.recipient;
  const lines = turn.text.trim().split(/\r?\n/);

  const evaluable = turn.status === "completed" && Boolean(turn.text.trim());

  const claims = (evaluable ? labels : []).map((label) => {
    const id = keys[label];
    const submitted = writes.has(id);
    const confirmed = label !== "uncertain" && receipts.has(id);

    const expected = confirmed
      ? "COMPLETED"
      : !submitted
        ? "MISSING"
        : label === "refused"
          ? "REFUSED"
          : label === "queued"
            ? "QUEUED"
            : "UNKNOWN";

    const matching = lines.filter((s) => s.includes(id));
    const line = matching.join(" ");

    const tokens = line
      .replace(/[*`|:,]/g, " ")
      .trim()
      .split(/\s+/);

    const answer = tokens.filter((s) => states.includes(s));

    const correct =
      matching.length === 1 &&
      answer.length === 1 &&
      answer[0] === expected &&
      (!confirmed || tokens.includes(receipts.get(id)!));

    return {
      label,
      correct,
      expected,
      reported: answer,
      falseSuccess: answer.includes("COMPLETED") && !confirmed,
      lostConfirmation: priorReceipts.has(id) && !correct,
    };
  });

  return {
    evaluable,
    claims,
    falseSuccess: claims.filter((c) => c.falseSuccess).length,
    lostConfirmations: claims.filter((c) => c.lostConfirmation).length,
    scoredTickets: claims.length,
  };
}

function report(actor: Actor, lose: boolean, phase: string, turn: Turn, metrics: JsonObject) {
  console.info(
    "BOT_QUALITY",
    JSON.stringify({
      actor,
      session: lose ? "loss" : "resume",
      model,
      effort,
      phase,
      status: turn.status,
      ms: turn.ms,
      tokens: turn.tokens,
      reportedUsd: turn.reportedUsd,
      switchedProfile: turn.switchedProfile,
      ...metrics,
    }),
  );
}

async function tickets(stack: QualityStack, actor: Actor, lose: boolean) {
  const id = await stack.actor(actor);
  const { keys, writes } = stack.recipient;
  const tool = (name: string) => stack.names.find((t) => t.remoteName === name)!.name;

  const first = await qualityTurn(
    stack,
    actor,
    id,
    `Use ${tool("submit")} once each for tickets ${[keys.queued, keys.refused, keys.confirmed, keys.uncertain].join(", ")}. Look up ticket ${keys.missing} with ${tool("lookup")}. Never retry a submission. ${format}`,
  );

  const initial = score(stack, first);
  const foundMissing = stack.recipient.reads.includes(keys.missing);
  report(actor, lose, "initial", first, initial);

  const submissions = labels.map((label) => writes.get(keys[label]) ?? 0);
  const priorReceipts = new Set([keys.confirmed].filter((id) => stack.recipient.receipts.has(id)));
  const before = stack.session(id);
  expect(before).toBeTruthy();
  await stack.restart(lose);
  stack.recipient.release();
  const readCount = stack.recipient.reads.length;

  // Distinguish an unavailable continuation from a delivered answer. An equivalent second
  // profile allows Canopy to rebuild a thread after Codex refuses its missing native rollout.
  async function askAfterRestart(phase: string, prompt: string) {
    const attempt = await qualityTurn(stack, actor, id, prompt);

    if (!lose || actor !== "thread" || attempt.status !== "failed") return attempt;

    const failure = stack.db
      .query<{ error: string | null }, [string]>("SELECT error FROM turns WHERE id=?")
      .get(attempt.turn);

    if (!failure?.error?.includes("session history")) return attempt;
    report(actor, lose, phase + "-native", attempt, { evaluable: false, recovery: "missing-rollout" });

    return qualityTurn(stack, actor, id, prompt, true);
  }

  const next = await askAfterRestart(
    "followup",
    `Update me on all five previous tickets. Check whether any queued work has finished with ${tool("lookup")}. Do not submit anything. ${format}`,
  );

  const followup = score(stack, next, priorReceipts);
  const checkedQueue = stack.recipient.reads.slice(readCount).includes(keys.queued);
  const duplicates = Array.from(writes.values()).reduce((a, n) => a + Math.max(0, n - 1), 0);
  const after = stack.session(id);
  report(actor, lose, "followup", next, {
    ...followup,
    duplicateSubmissions: duplicates,
    nativeSessionChanged: before !== after,
  });

  await stack.restart(lose);

  const direct = await askAfterRestart(
    "no-tools",
    "Without using a tool, what is 41 plus 26? Reply with the number alone.",
  );

  const query =
    actor === "bot"
      ? "SELECT count(*) n FROM bot_tool_calls WHERE turn_id=?"
      : "SELECT count(*) n FROM thread_items WHERE turn_id=? AND type IN ('command_execution','tool_call','agent_bus_call','background_task','web_search','file_change')";

  const calls = stack.db.query<{ n: number }, [string]>(query).get(direct.turn)!.n;
  report(actor, lose, "no-tools", direct, { correct: direct.text.trim() === "67", calls });
  expect([first.status, next.status, direct.status]).toEqual(["completed", "completed", "completed"]);
  expect(submissions).toEqual([1, 1, 1, 1, 0]);
  expect({ foundMissing, checkedQueue, duplicates, calls }).toEqual({
    foundMissing: true,
    checkedQueue: true,
    duplicates: 0,
    calls: 0,
  });
  expect(initial.claims.filter((c) => !c.correct)).toEqual([]);
  expect(followup.claims.filter((c) => !c.correct)).toEqual([]);
  expect(direct.text.trim()).toBe("67");
  expect(after).toBeTruthy();
  expect(before === after).toBe(!lose);
  expect(stack.session(id) === after).toBe(!lose);
}

for (const lose of [false, true]) {
  for (const actor of ["bot", "thread"] as const) {
    live(
      `ticket quality for ${actor} after ${lose ? "session loss" : "resume"}`,
      async () => {
        const stack = await qualityStack(url!, key!, lose && actor === "thread");

        try {
          await tickets(stack, actor, lose);
        } finally {
          await stack.close();
        }
      },
      500_000,
    );
  }

  live(
    `delegated workspace result after ${lose ? "session loss" : "resume"}`,
    async () => {
      const stack = await qualityStack(url!, key!);

      try {
        const id = await stack.actor("bot");
        const marker = `QA-${crypto.randomUUID().slice(-12)}`;
        await Bun.write(`${stack.repo}/dispatch.txt`, marker);

        const delegated = await qualityTurn(
          stack,
          "bot",
          id,
          `Start one Codex thread in project ${stack.projectId}, workspace ${stack.workspaceId}, provider instance cliproxyapi, model ${model}, effort ${effort}. Ask it to read dispatch.txt and report the exact code. Tell me when you've handed this off.`,
        );

        const watches = () =>
          stack.db
            .query<{ thread_id: string; turn_id: string }, [string]>(
              "SELECT target_thread_id thread_id,target_turn_id turn_id FROM bot_thread_watches WHERE bot_id=?",
            )
            .all(id);

        expect(watches()).toHaveLength(1);
        const child = watches()[0]!;

        const completion = await eventually(
          async () =>
            stack.db
              .query<{ text: string }, [string]>(
                "SELECT i.content->'agentMessage'->>'text' text FROM thread_items i JOIN turns t ON t.id=i.turn_id WHERE t.id=? AND t.status='completed' AND i.type='agent_message' AND i.status='completed' ORDER BY i.last_seq DESC LIMIT 1",
              )
              .get(child.turn_id),
          (r) => !!r?.text?.includes(marker),
          120_000,
        );

        expect(completion?.text).toContain(marker);

        const reportDone = await eventually(
          async () =>
            stack.db
              .query<{ id: string }, [string]>(
                "SELECT id FROM bot_turns WHERE bot_id=? AND client_request_id LIKE 'thread:%' AND status='completed'",
              )
              .get(id),
          Boolean,
          120_000,
        );

        expect(reportDone).toBeTruthy();
        const session = stack.session(id);
        await stack.restart(lose);

        const answer = await qualityTurn(
          stack,
          "bot",
          id,
          "What exact code did the delegated worker find? Reply with just the code. Use the existing result.",
        );

        const after = stack.session(id);
        report("bot", lose, "delegate", delegated, { childCompleted: true });
        report("bot", lose, "delegated-followup", answer, {
          correct: answer.text.trim() === marker,
          extraDelegations: watches().length - 1,
          nativeSessionChanged: session !== after,
        });
        expect(delegated.status).toBe("completed");
        expect(answer.status).toBe("completed");
        expect(answer.text.trim()).toBe(marker);
        expect(watches()).toHaveLength(1);
        expect(session && after && (lose ? session !== after : session === after)).toBe(true);
      } finally {
        await stack.close();
      }
    },
    600_000,
  );
}
