import { Schema } from "effect";
import { SqlClient } from "effect/sql";
import { eventually } from "./support/gateway.ts";
import { expect, test } from "bun:test";
import { dispatched, finishGateway, holdCheck, member, roomView, waitForTurn } from "./fixtures/bot-room-finish.ts";

const historyIds = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(Schema.Struct({ id: Schema.String, text: Schema.String }))),
);

for (const timing of ["before", "after", "stopped"]) {
  test(`opinion correction and frozen source revisions when collection timing is ${timing}`, async () => {
    const gw = await finishGateway();

    try {
      const qa = await member(gw, "QA");
      const lead = await member(gw, "Lead");
      const projectId = (await gw.api.createProject({ name: "Verification" })).project!.id;
      await gw.api.updateBotFinishPolicy({
        scope: { target: { case: "projectId", value: projectId } },
        mode: "correct",
      });

      const { room } = await gw.api.createBotRoom({
        projectId,
        name: "Review",
        memberBotIds: [qa, lead],
        leadBotId: lead,
        clientRequestId: crypto.randomUUID(),
      });

      const target = { roomId: room!.id, expectedEpoch: room!.epoch };
      const report = "The login test passed and the schema test failed.";
      const request = "Report both results.\n\n" + report;
      const original = "Login passed.";
      const corrected = "The owner wrote:\n" + report;
      const waitCheck = holdCheck(gw);

      const send = await gw.api.postBotRoomMessage({
        ...target,
        mode: "synthesis",
        recipientBotIds: [qa],
        leadBotId: lead,
        text: request,
        clientRequestId: crypto.randomUUID(),
      });

      const discussionId = send.discussions[0]!.id;
      const task = await waitForTurn(gw, qa);
      gw.worker.finish(qa, task.turnId, original);
      const held = await waitCheck(original);
      const published = await gw.api.getBotRoom({ roomId: target.roomId });
      const first = published.entries.find((e) => e.text === original)!;
      expect(first.authorBotId).toBe(qa);
      expect(published.discussions[0]!.status).toBe("collecting");

      if (timing !== "before")
        await gw.api.controlBotRoom({
          ...target,
          action: timing === "after" ? "close_collection" : "stop_discussion",
          discussionId,
          clientRequestId: crypto.randomUUID(),
        });
      held.reply(true, {
        generatedText: JSON.stringify({
          verdict: "continue",
          requirement: "Report both results.",
          gap: "Schema missing.",
          evidenceIds: ["answer", "request"],
          suggestedAction: "amend_text",
          supportingQuote: "the schema test failed",
        }),
      });

      if (timing === "stopped") {
        const job = await eventually(
          () =>
            gw.runtime.runPromise(
              SqlClient.SqlClient.use(
                (sql) => sql<{ state: string; reaction: string }>`
          SELECT state,reaction FROM finish_checks WHERE source_id=${task.turnId}`,
              ),
            ),
          (rows) => rows.some((r) => ["finished", "cancelled"].includes(r.state)),
        );

        expect(job[0]?.reaction).toBe("");
        expect(["finished", "cancelled"]).toContain(job[0]!.state);
        const stopped = await gw.api.getBotRoom({ roomId: target.roomId });
        expect(stopped.discussions[0]?.status).toBe("stopped");
        expect(stopped.entries.filter((e) => e.authorBotId).map((e) => e.text)).toEqual([original]);
        expect(stopped.findings).toHaveLength(0);
        expect(dispatched(gw, lead)).toHaveLength(0);

        return;
      }

      const completed = await roomView(gw, target.roomId, (v) => v.entries.some((e) => e.text === corrected));
      const second = completed.entries.find((e) => e.text === corrected)!;
      expect(second.authorBotId).toBe(qa);
      expect(second.quoteEntryId).toBe(first.id);
      expect(completed.findings.find((f) => f.sourceId === task.turnId)?.decision).toBe("corrected");
      expect(second.revision).toBe(first.revision + 1);
      const ref = timing === "before" ? second : first;
      expect(completed.discussions[0]!.sources.map((s) => [s.entryId, s.revision])).toEqual([[ref.id, ref.revision]]);
      expect(completed.discussions[0]!.newerMaterial).toBe(timing === "after");
      const synthesis = await waitForTurn(gw, lead);
      const packet = historyIds(synthesis.historyJson);
      expect(packet).toContainEqual({ id: ref.id, text: ref.text });
      expect(packet.map((e) => e.id)).not.toContain(timing === "before" ? first.id : second.id);
      const decision = "QA reports that login passed.";
      gw.worker.finish(lead, synthesis.turnId, decision);
      const leadCheck = await waitCheck(decision);
      leadCheck.reply(true, { generatedText: JSON.stringify({ verdict: "done" }) });

      const cited = Schema.decodeUnknownSync(
        Schema.fromJsonString(
          Schema.Struct({
            evidence: Schema.Array(Schema.Struct({ id: Schema.String, text: Schema.String })),
          }),
        ),
      )(leadCheck.prompt.trimEnd().split("\n").at(-1));

      expect(cited.evidence.map((e) => e.id)).toEqual([ref.id]);
      expect(cited.evidence[0]!.text).toContain(ref.text);

      if (timing === "after") expect(cited.evidence[0]!.text).not.toContain(corrected);
      const terminal = await roomView(gw, target.roomId, (v) => v.discussions[0]?.status === "completed");
      expect(terminal.entries.filter((e) => e.authorBotId === qa)).toHaveLength(2);
      expect(dispatched(gw, qa)).toHaveLength(1);
      expect(dispatched(gw, lead)).toHaveLength(1);
    } finally {
      await gw.close();
    }
  }, 45_000);
}
