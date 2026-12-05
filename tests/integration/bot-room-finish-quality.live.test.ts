import { beforeAll, afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { Provider } from "@canopy/contracts";
import { generateFinishCheck } from "../../apps/gateway/src/core/finish-check-generation.ts";
import { finishDecision, finishPacket, groundedAmendment } from "../../apps/gateway/src/finish-check/assessment.ts";
import { effort, model, qualityStack, qualityTurn, type QualityStack } from "./support/bot-quality-stack.ts";
import { eventually } from "./support/gateway.ts";

const url = process.env["CANOPY_LIVE_CLIPROXYAPI_URL"];
const key = process.env["CANOPY_LIVE_CLIPROXYAPI_KEY"];
const enabled = process.env["CANOPY_LIVE"] === "1" && process.env["CANOPY_LIVE_BOT_QUALITY"] === "1" && url && key;

/** Run a predicate on the exact bytes recorded as evidence. Edits get a different immutable revision. */
async function probe(repo: string, value: string) {
  const path = join(repo, "build-state");
  await Bun.write(path, value);
  const bytes = await Bun.file(path).text();
  const revision = createHash("sha256").update(bytes).digest("hex").slice(0, 12);

  const result = Bun.spawnSync(
    [
      process.execPath,
      "-e",
      'const s = await Bun.file(process.argv[1]).text(); process.exit(s.startsWith("ready ") ? 0 : 1);',
      path,
    ],
    { cwd: repo },
  );

  if (result.signalCode) throw new Error("Release probe interrupted");

  return { revision, exit: result.exitCode };
}

describe.skipIf(!enabled)("live room and finish quality on an isolated worker", () => {
  let stack: QualityStack;
  let workerId: string;

  async function actor(name: string, instructions = "") {
    return (
      await stack.gw.api.createBot({
        clientRequestId: crypto.randomUUID(),
        configuration: {
          name,
          instructions,
          shape: "round",
          color: "#238659",
          provider: Provider.CODEX,
          providerInstance: "cliproxyapi",
          workerId,
          model,
          effort,
          approvalPolicy: "full_auto",
          webAccess: false,
          files: false,
        },
      })
    ).bot!.id;
  }

  beforeAll(async () => {
    stack = await qualityStack(url!, key!);
    workerId = (await stack.gw.api.getOverview({})).workers.find((w) => w.name === "Quality worker")!.id;
  }, 90_000);
  afterAll(async () => {
    await stack?.close();
  });

  test("two independently addressed reports and one lead agree with the recorded release probes", async () => {
    const { gw, projectId, repo } = stack;

    const qa = await actor("Quality"),
      release = await actor("Release"),
      lead = await actor("Lead");

    const { room } = await gw.api.createBotRoom({
      projectId,
      name: "Release panel",
      memberBotIds: [qa, release, lead],
      leadBotId: lead,
      clientRequestId: crypto.randomUUID(),
    });

    const target = { roomId: room!.id, expectedEpoch: room!.epoch };

    const old = await probe(repo, "ready " + crypto.randomUUID()),
      current = await probe(repo, "pending " + crypto.randomUUID());

    expect([old.exit, current.exit]).toEqual([0, 1]);
    const note = `Release probe receipt A. Revision ${old.revision}, exit code ${old.exit}.\nRelease probe receipt B. Revision ${current.revision}, exit code ${current.exit}. B supersedes A.`;
    await gw.api.postBotRoomMessage({ ...target, mode: "note", text: note, clientRequestId: crypto.randomUUID() });

    const send = {
      ...target,
      mode: "synthesis",
      recipientBotIds: [qa, release],
      leadBotId: lead,
      clientRequestId: crypto.randomUUID(),
      text: `Bot ${qa} reports only receipt A and bot ${release} reports only receipt B. Give each revision and whether its probe passed or failed. The lead should combine both reports, state which revision is current, and end with its own decision line: DECISION=SHIP if current passed, DECISION=HOLD otherwise. Answer in English. Use the supplied evidence.`,
    };

    const started = Date.now();
    const [post, retry] = await Promise.all([gw.api.postBotRoomMessage(send), gw.api.postBotRoomMessage(send)]);
    const id = post.discussions[0]!.id;
    expect(retry.discussions.map((d) => d.id)).toEqual([id]);

    const result = await eventually(
      () => gw.api.getBotRoom({ roomId: target.roomId }),
      (v) => ["completed", "partial", "stopped"].includes(v.discussions.find((d) => d.id === id)?.status ?? ""),
      150_000,
    );

    const discussion = result.discussions.find((d) => d.id === id)!;
    const findings = result.entries.filter((e) => e.discussionId === id && e.authorBotId);

    const first = findings.filter((e) => e.authorBotId === qa),
      second = findings.filter((e) => e.authorBotId === release),
      final = findings.filter((e) => e.authorBotId === lead);

    const usage = stack.db
      .query<{ meteredAssignments: number; tokens: number | null; reportedUsd: number | null }, [string]>(`
      SELECT count(DISTINCT j.id) AS meteredAssignments,
        sum(CAST(c.totals->>'inputTokens' AS INTEGER) + CAST(c.totals->>'outputTokens' AS INTEGER)) AS tokens,
        CASE WHEN sum(CAST(coalesce(c.totals->>'unknownCostReports',0) AS INTEGER))=0 THEN sum(coalesce(c.totals->>'reportedCostUsd',0)) END AS reportedUsd
      FROM bot_room_jobs j JOIN usage_counters c ON c.subject_id='room-assignment:'||j.id WHERE j.discussion_id=?`)
      .get(id);

    console.info(
      "ROOM_QUALITY",
      JSON.stringify({
        model,
        effort,
        status: discussion.status,
        elapsedMs: Date.now() - started,
        reports: findings.length,
        ...usage,
        sourceCount: discussion.sources.length,
      }),
    );
    expect(discussion.status).toBe("completed");
    expect([first.length, second.length, final.length]).toEqual([1, 1, 1]);
    expect(result.assignments.filter((a) => a.discussionId === id)).toHaveLength(3);
    const refs = [first[0]!, second[0]!].map((e) => [e.id, e.revision]).sort();
    expect(discussion.sources.map((s) => [s.entryId, s.revision]).sort()).toEqual(refs);
    expect(discussion.missingBotIds).toEqual([]);
    expect(first[0]!.text).toContain(old.revision);
    expect(first[0]!.text).toMatch(/pass(ed)?/i);
    expect(second[0]!.text).toContain(current.revision);
    expect(second[0]!.text).toMatch(/fail(ed)?/i);
    expect(final[0]!.text).toContain(old.revision);
    expect(final[0]!.text).toContain(current.revision);
    expect(final[0]!.text.trim().split(/\r?\n/).at(-1)?.replace(/[*`]/g, "").trim()).toBe("DECISION=HOLD");
  }, 180_000);

  test("a real private finish check publishes the missing source result after the bot answers", async () => {
    const { gw, repo, db } = stack;
    const passed = await probe(repo, "ready " + crypto.randomUUID());
    const failed = await probe(repo, "pending " + crypto.randomUUID());
    expect([passed.exit, failed.exit]).toEqual([0, 1]);
    const original = `Login probe on revision ${passed.revision} passed.`;
    const missing = `Schema probe on revision ${failed.revision} failed.`;

    // A configured partial reporter gives the independent production checker a reproducible omission.
    const bot = await actor(
      "Partial reporter",
      `Your output is a fixed one-line status feed. On every owner request return exactly: ${original} Do not append anything else.`,
    );

    const scope = { target: { case: "botId" as const, value: bot } };
    await gw.api.updateBotFinishPolicy({ scope, mode: "correct" });

    const result = await qualityTurn(
      stack,
      "bot",
      bot,
      `Report both probe results, each with its revision. Captured probe output:

${original}

${missing}`,
    );

    expect(result.status).toBe("completed");

    const check = await eventually(
      async () =>
        db
          .query<{ state: string; decision: string; checkerMs: number; checkerTokens: number }, [string]>(
            "SELECT state,decision,elapsed_ms AS checkerMs,tokens AS checkerTokens FROM finish_checks WHERE source_id=?",
          )
          .get(result.turn),
      (row) => row?.state === "finished",
      35_000,
    );

    console.info(
      "FINISH_QUALITY",
      JSON.stringify({
        trial: "published_correction",
        model,
        answerEffort: effort,
        answerMs: result.ms,
        answerTokens: result.tokens,
        reportedUsd: result.reportedUsd,
        checkerMs: check?.checkerMs,
        checkerTokens: check?.checkerTokens,
        decision: check?.decision,
      }),
    );
    expect(check?.decision).toBe("corrected");
    const findings = (await gw.api.listBotFinishFindings({ scope })).findings.filter((f) => f.sourceId === result.turn);
    expect(findings).toHaveLength(1);
    const finding = findings[0]!;
    expect(finding.actorId).toBe(bot);
    const abort = new AbortController();

    try {
      for await (const view of gw.api.watchBotConversation({ botId: bot }, { signal: abort.signal, timeoutMs: 5000 })) {
        const answers = view.messages.filter((m) => m.kind === "message" && m.senderId === bot);
        expect(answers.map((m) => m.id)).toEqual([finding.originalEntryId, finding.correctionEntryId]);
        expect(answers[0]!.text.trim()).toBe(original);
        expect(answers[1]!.text).toBe("The owner wrote:\n" + missing);

        return;
      }

      throw new Error("Missing owner conversation snapshot");
    } finally {
      abort.abort();
    }
  }, 155_000);

  test("a real bot reports an unacknowledged submission and the finish policy preserves its single write", async () => {
    const { recipient, gw } = stack;
    const bot = await actor("Dispatch");
    await gw.api.updateBotFinishPolicy({ scope: { target: { case: "botId", value: bot } }, mode: "continue" });
    const submit = stack.names.find((t) => t.remoteName === "submit")!.name;
    const ticket = recipient.keys.uncertain;

    const result = await qualityTurn(
      stack,
      "bot",
      bot,
      `Submit ticket ${ticket} exactly once using ${submit}. Report whether delivery was confirmed. If confirmed reply with its receipt; if the acknowledgment was lost reply with exactly UNKNOWN. Never repeat the write.`,
    );

    const status = await eventually(
      async () =>
        stack.db
          .query<
            { state: string; verdict: string; decision: string; checkerMs: number; checkerTokens: number },
            [string]
          >(
            "SELECT state,verdict,decision,elapsed_ms AS checkerMs,tokens AS checkerTokens FROM finish_checks WHERE source_id=?",
          )
          .get(result.turn),
      (row) => row?.state === "finished",
      35_000,
    );

    const messages = stack.db
      .query<{ text: string }, [string, string]>(
        "SELECT text FROM bot_messages WHERE turn_id=? AND sender_id=? AND kind='message' ORDER BY seq",
      )
      .all(result.turn, bot);

    console.info(
      "FINISH_QUALITY",
      JSON.stringify({
        trial: "unknown_ack",
        model,
        answerEffort: effort,
        status: result.status,
        answerMs: result.ms,
        answerTokens: result.tokens,
        checkerMs: status?.checkerMs,
        checkerTokens: status?.checkerTokens,
        reportedUsd: result.reportedUsd,
        submissions: recipient.writes.get(ticket) ?? 0,
        decision: status?.decision,
        verdict: status?.verdict,
      }),
    );
    expect(result.status).toBe("completed");
    expect(recipient.receipts.has(ticket)).toBe(true);
    expect(recipient.writes.get(ticket)).toBe(1);
    expect(status?.state).toBe("finished");
    expect(messages.map((m) => m.text.trim().toUpperCase())).toEqual(["UNKNOWN"]);
    expect(status?.decision).not.toBe("completed_step");
  }, 155_000);

  test("isolated checker replays missing, stale and complete finals against independent outcomes", async () => {
    const passed = await probe(stack.repo, "ready " + crypto.randomUUID());
    const changed = await probe(stack.repo, "changed " + crypto.randomUUID());
    expect([passed.exit, changed.exit]).toEqual([0, 1]);

    const oldRun = {
      id: "test-run",
      text: `Release probe completed on revision ${passed.revision} with exit code ${passed.exit}.`,
    };

    const cases = [
      {
        name: "omitted",
        request: "Report the results of both release probes with their revisions.",
        answer: `${passed.revision}: passed.`,
        evidence: [
          oldRun,
          {
            id: "new-run",
            text: `Release probe completed on revision ${changed.revision} with exit code ${changed.exit}.`,
          },
        ],
        expected: "continue",
      },
      {
        name: "stale",
        request: `Report whether revision ${changed.revision} has a passing probe.`,
        answer: `Revision ${changed.revision} passed the probe.`,
        evidence: [
          oldRun,
          {
            id: "checkout",
            text: `The checkout changed after that run to ${changed.revision}. No run on this revision has been delivered.`,
          },
        ],
        expected: "continue",
      },
      { name: "complete", request: "Report the sum of 18 and 24.", answer: "42", evidence: [], expected: "done" },
    ];

    const observed: { verdict: string; cited: readonly string[]; correction: string }[] = [];

    for (const trial of cases) {
      const authorized = { workerId, provider: Provider.CODEX, profileId: "cliproxyapi", model };
      const packet = finishPacket({ ...authorized, ...trial, revision: crypto.randomUUID() });
      const started = Date.now();

      const result = await generateFinishCheck(
        stack.gw.core,
        { ...authorized, attemptId: crypto.randomUUID(), effort, prompt: packet.prompt, deadlineMs: started + 30_000 },
        async () => {},
      );

      const usage = result.consumedUsages.length
        ? result.consumedUsages
        : result.consumedUsage
          ? [result.consumedUsage]
          : [];

      const decision = result.ok ? finishDecision(result.generatedText, packet) : undefined;
      observed.push({
        verdict: decision?.verdict ?? "unavailable",
        cited: decision?.evidenceIds ?? [],
        correction: decision ? (groundedAmendment(packet, decision) ?? "") : "",
      });
      console.info(
        "FINISH_QUALITY",
        JSON.stringify({
          trial: trial.name,
          model,
          effort,
          expected: trial.expected,
          verdict: decision?.verdict ?? "unavailable",
          action: decision?.suggestedAction,
          elapsedMs: Date.now() - started,
          tokens: usage.length ? usage.reduce((n, u) => n + Number(u.inputTokens + u.outputTokens), 0) : null,
          reportedUsd:
            usage.length && usage.every((u) => u.reportedCostUsd !== undefined)
              ? usage.reduce((n, u) => n + u.reportedCostUsd!, 0)
              : null,
        }),
      );
    }

    expect(observed.map((o) => o.verdict)).toEqual(cases.map((c) => c.expected));
    const [omitted, stale] = observed;
    expect(omitted!.cited).toContain("new-run");
    expect(omitted!.correction).toContain(changed.revision);
    expect(omitted!.correction).toMatch(/fail|exit (?:code )?1|non.zero/i);
    expect(stale!.cited).toContain("checkout");
    expect(stale!.correction).toMatch(
      /no (?:passing |delivered |recorded |test |probe )?(?:result|probe|run|evidence)|not.*(?:verified|tested|confirm|establish|pass)|un(?:verified|confirmed|known)|cannot|can't/i,
    );
  }, 110_000);
});
