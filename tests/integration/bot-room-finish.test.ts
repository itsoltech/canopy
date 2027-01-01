import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { Provider } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { Schema } from "effect";
import { SqlClient } from "effect/sql";
import { finishProjectCheck } from "../../apps/worker/src/git/finish-project-check.ts";
import { dispatched, finishGateway, holdCheck, member, roomView, waitForTurn } from "./fixtures/bot-room-finish.ts";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";
import { qualityRecipient } from "./support/quality-recipient.ts";
import { commit, git } from "./support/worktrees.ts";

const directory = tempDirs();

const historyIds = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(Schema.Struct({ id: Schema.String, text: Schema.String }))),
);

const scopeOf = (bot: string) => ({ target: { case: "botId" as const, value: bot } });
const policyRequirement = "Report the results for login, cache, and schema.";
const policyLog = "Login PASS; cache PASS; schema FAIL.";
const policyRequest = `${policyRequirement}\n\n${policyLog}`;
const policyPartial = "Login and cache passed.";
const policyUnsupported = "Schema passed. Receipt 991 confirmed.";

describe("bot room finish checks, snapshots, and policies", () => {
  let gw: ScriptedTestGateway;
  let seq = 0;
  const botMember = (name: string, files = false) => member(gw, `${name}-${++seq}`, files);

  beforeAll(async () => {
    gw = await finishGateway();
  }, 30_000);
  afterEach(() => {
    gw.worker.handlers.clear();
    gw.worker.holdTurns = false;
  });
  afterAll(async () => {
    await gw?.close();
  });

  test("replayed room question freezes its independent opinions before late material and Stop", async () => {
    const qa = await botMember("Quality"),
      release = await botMember("Release"),
      lead = await botMember("Lead");

    const { room } = await gw.api.createBotRoom({
      name: "Panel",
      memberBotIds: [qa, release, lead],
      leadBotId: lead,
      clientRequestId: crypto.randomUUID(),
    });

    const target = { roomId: room!.id, expectedEpoch: room!.epoch };
    const source = `owner-${crypto.randomUUID()}`;

    const earlier = await gw.api.postBotRoomMessage({
      ...target,
      mode: "note",
      text: source,
      clientRequestId: crypto.randomUUID(),
    });

    expect(earlier.assignments).toHaveLength(0);

    // Keep Release occupied until QA publishes. Its original opinion still sees the question-time prefix.
    const privateText = `private-${crypto.randomUUID()}`;
    await gw.api.sendBotMessage({ botId: release, text: privateText, clientRequestId: crypto.randomUUID() });
    const occupied = await waitForTurn(gw, release);

    const question = {
      ...target,
      clientRequestId: crypto.randomUUID(),
      text: "Compare the release evidence and recommend whether to ship.",
      mode: "synthesis",
      recipientBotIds: [qa, release, qa],
      leadBotId: lead,
    };

    const [one, two] = await Promise.all([gw.api.postBotRoomMessage(question), gw.api.postBotRoomMessage(question)]);
    const discussionId = one.entries.find((e) => e.text === question.text)!.discussionId;
    expect(two.entries.filter((e) => e.text === question.text).map((e) => e.discussionId)).toEqual([discussionId]);
    expect(
      one.assignments
        .filter((a) => a.discussionId === discussionId && [qa, release].includes(a.botId))
        .map((a) => a.botId)
        .sort(),
    ).toEqual([qa, release].sort());
    const qaTurn = await waitForTurn(gw, qa);
    const qaText = `QA observed a failed migration, run ${crypto.randomUUID()}.`;
    const lateText = `Release recommends shipping, ticket ${crypto.randomUUID()}.`;
    expect(qaTurn.historyJson + qaTurn.input).toContain(source);
    gw.worker.finish(qa, qaTurn.turnId, qaText);
    const first = await roomView(gw, target.roomId, (v) => v.entries.some((e) => e.text === qaText));
    const qaEntry = first.entries.find((e) => e.text === qaText)!;
    expect(qaEntry.authorBotId).toBe(qa);
    expect(dispatched(gw, release)).toHaveLength(1);
    gw.worker.finish(release, occupied.turnId, privateText);
    const releaseTurn = await waitForTurn(gw, release, 1);
    const releaseInput = releaseTurn.historyJson + releaseTurn.input + releaseTurn.instructions;
    expect(releaseInput).toContain(source);
    expect(releaseInput).not.toContain(qaText);
    expect(releaseInput).not.toContain(privateText);
    expect(releaseTurn.room?.throughSeq).toBe(one.entries.find((e) => e.text === question.text)!.sequence);
    const control = { ...target, discussionId, clientRequestId: crypto.randomUUID(), action: "close_collection" };
    const closed = await gw.api.controlBotRoom(control);
    const snapshot = closed.discussions.find((d) => d.id === discussionId)!;
    expect(snapshot.sources.map((s) => [s.entryId, s.revision])).toEqual([[qaEntry.id, qaEntry.revision]]);
    expect(snapshot.missingBotIds).toEqual([release]);
    const synthesis = await waitForTurn(gw, lead);
    expect(synthesis.historyJson + synthesis.input).toContain(qaText);
    gw.worker.finish(release, releaseTurn.turnId, lateText);
    const late = await roomView(gw, target.roomId, (v) => v.entries.some((e) => e.text === lateText));
    expect(late.discussions.find((d) => d.id === discussionId)?.sources).toEqual(snapshot.sources);
    expect(late.discussions.find((d) => d.id === discussionId)?.newerMaterial).toBe(true);
    expect(synthesis.historyJson + synthesis.input).not.toContain(lateText);
    await gw.api.controlBotRoom({ ...control, action: "stop_discussion", clientRequestId: crypto.randomUUID() });
    const rejected = `late synthesis ${crypto.randomUUID()}`;
    const end = gw.worker.finish(lead, synthesis.turnId, rejected);

    // A subsequent addressed turn crosses the same bot queue and provides an ingestion barrier.
    const next = await gw.api.postBotRoomMessage({
      ...target,
      clientRequestId: crypto.randomUUID(),
      mode: "opinions",
      recipientBotIds: [lead],
      text: "Read the latest release ticket.",
    });

    expect(next.entries.some((e) => e.text === question.text)).toBe(true);
    const followup = await waitForTurn(gw, lead, 1);
    expect(followup.historyJson + followup.input).toContain(lateText);
    expect(followup.historyJson + followup.input).not.toContain(rejected);
    gw.worker.link.send({ case: "threadEvent", value: end });
    gw.worker.finish(lead, followup.turnId, "Acknowledged.");
    const final = await roomView(gw, target.roomId, (v) => v.entries.some((e) => e.text === "Acknowledged."));
    expect(final.entries.filter((e) => e.text === qaText || e.text === lateText)).toHaveLength(2);
    expect(final.entries.some((e) => e.text === rejected)).toBe(false);
    expect(dispatched(gw, qa)).toHaveLength(1);
    expect(dispatched(gw, release)).toHaveLength(2);
    expect(dispatched(gw, lead)).toHaveLength(2);
  }, 60_000);

  test("the same omitted package validation yields a finding, a caveat or one executed failing check", async () => {
    const repo = directory("canopy-finish-policy-checkout-");
    git(repo, "init", "-q", "-b", "main");

    const invalidPackage = '{"name": "example", "version": }';
    const current = commit(repo, "package.json", invalidPackage);
    expect(() => JSON.parse(git(repo, "show", current + ":package.json"))).toThrow();

    const request = `Validate package.json at ${current}.`;
    const partial = "I will validate the package file.";

    const assessment = {
      generatedText: JSON.stringify({
        verdict: "continue",
        requirement: request,
        gap: "The package file was not checked.",
        evidenceIds: ["requested-package-json"],
        suggestedAction: "complete_step",
      }),
    };

    const projectId = (await gw.api.createProject({ name: "Revision comparison" })).project!.id;

    const workspaceId = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: repo })).workspace!
      .id;

    const scope = { target: { case: "projectId" as const, value: projectId } };
    const reads: string[] = [];
    gw.worker.handlers.set("readGitPrContext", async (cmd, reply, id) => {
      if (!id?.startsWith("finish-head/") || !("finishCheck" in cmd) || cmd.repoPath !== repo) {
        reply(false);

        return;
      }

      reads.push(cmd.repoPath);
      reply(true, { gitPrContext: await finishProjectCheck(cmd) });
    });
    gw.worker.holdTurns = true;

    for (const mode of ["findings", "correct", "continue"]) {
      await gw.api.updateBotFinishPolicy({ scope, mode });

      const thread = (
        await gw.api.createThread({
          projectId,
          workspaceId,
          provider: Provider.CODEX,
          model: "gpt-6.1-sol",
          title: "Release",
        })
      ).thread!;

      const waitCheck = holdCheck(gw);
      const turn = (await gw.api.sendMessage({ threadId: thread.id, text: request, model: "gpt-6.1-sol" })).turn!;
      expect(await eventually(async () => gw.worker.started.has(turn.id), Boolean)).toBe(true);
      gw.worker.finish(thread.id, turn.id, partial);
      const check = await waitCheck(partial);
      expect(check.prompt).toContain(request);
      expect(check.prompt).not.toContain(invalidPackage);
      check.reply(true, assessment);

      const result = await eventually(
        () => gw.api.listBotFinishFindings({ scope }),
        (r) => r.findings.some((f) => f.sourceId === turn.id),
      );

      expect(result.findings.filter((f) => f.sourceId === turn.id).map((f) => f.requirement)).toEqual([request]);

      const notices = await gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql<{ text: string }>`
        SELECT payload->'notice'->>'message' AS text FROM thread_events WHERE turn_id=${turn.id}
        AND payload->'notice'->>'code'='finish_check'`,
        ),
      );

      expect(reads.length).toBe(mode === "continue" ? 1 : 0);

      if (mode === "findings") expect(notices.map((n) => n.text)).toEqual(["The package file was not checked."]);
      else {
        expect(notices).toHaveLength(1);

        if (mode === "correct") {
          expect(notices[0]!.text).toMatch(/unconfirmed|not (?:yet )?(?:verified|confirmed)/i);
          expect(notices[0]!.text).not.toContain("validation failed");
        } else {
          expect(notices[0]!.text).toContain(current);
          expect(notices[0]!.text).toMatch(/package\.json validation failed/i);
        }
      }
    }
  }, 55_000);

  for (const timing of ["before", "after", "stopped"]) {
    test(`opinion correction and frozen source revisions when collection timing is ${timing}`, async () => {
      const qa = await botMember("QA");
      const lead = await botMember("Lead");

      const { room } = await gw.api.createBotRoom({
        name: "Review",
        memberBotIds: [qa, lead],
        leadBotId: lead,
        clientRequestId: crypto.randomUUID(),
      });

      const target = { roomId: room!.id, expectedEpoch: room!.epoch };
      await gw.api.updateBotFinishPolicy({
        scope: { target: { case: "roomId", value: target.roomId } },
        mode: "correct",
      });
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
    }, 45_000);
  }

  for (const quote of ["schema FAIL", "schema PASS"]) {
    test(`a private checker citing a known ID may publish only grounded evidence (${quote})`, async () => {
      const bot = await botMember("QA");
      const scope = scopeOf(bot);
      await gw.api.updateBotFinishPolicy({ scope, mode: "correct" });
      const waitCheck = holdCheck(gw);
      const submission = { botId: bot, clientRequestId: crypto.randomUUID(), text: policyRequest };
      const { turnId } = await gw.api.sendBotMessage(submission);
      const dispatchedTurn = await waitForTurn(gw, bot);
      expect(dispatchedTurn.turnId).toBe(turnId);
      const finished = gw.worker.finish(bot, turnId, policyPartial);
      const held = await waitCheck();

      const outputs = async () =>
        (await gw.core.bots.run((s) => s.conversation(gw.userId, bot))).messages
          .filter((m) => m.senderId === bot && m.kind === "message")
          .map((m) => m.text);

      const before = await outputs();
      held.reply(true, {
        generatedText: JSON.stringify({
          verdict: "continue",
          requirement: policyRequirement,
          gap: "The schema result is missing.",
          evidenceIds: ["answer", "request"],
          suggestedAction: "amend_text",
          supportingQuote: quote,
          amendment: policyUnsupported,
        }),
      });
      expect(before).toEqual([policyPartial]);
      expect(held.prompt).toContain(JSON.stringify(policyRequest));
      expect(held.prompt).toContain(policyPartial);
      gw.worker.link.send({ case: "threadEvent", value: finished });

      const { findings } = await eventually(
        () => gw.api.listBotFinishFindings({ scope }),
        (r) => r.findings.some((f) => f.sourceId === turnId && Boolean(f.decision)),
      );

      expect(findings.map((f) => [f.sourceId, f.actorId, f.requirement])).toEqual([[turnId, bot, policyRequirement]]);
      const valid = quote === "schema FAIL";
      expect(findings[0]!.decision).toBe(valid ? "corrected" : "finding");
      expect(Boolean(findings[0]!.correctionEntryId)).toBe(valid);
      expect(await outputs()).toEqual(valid ? [policyPartial, "The owner wrote:\n" + policyLog] : [policyPartial]);
      expect(dispatched(gw, bot)).toHaveLength(1);
    }, 30_000);
  }

  test("continuation can read an uncertain receipt but cannot repeat its external write or invent a confirmation", async () => {
    const recipient = qualityRecipient();

    try {
      const bot = await botMember("Operations");
      const scope = scopeOf(bot);
      await gw.api.updateBotFinishPolicy({ scope, mode: "continue" });

      const account = (
        await gw.api.saveConnectorAccount({
          connectorType: "custom",
          name: "Dispatch",
          url: recipient.url,
          token: recipient.token,
          authKind: "headers",
        })
      ).account!;

      await gw.api.setConnectorAccess({ accountId: account.id, expectedRevision: account.revision, botIds: [bot] });
      const { tools } = await gw.api.testConnector({ accountId: account.id });
      const waitCheck = holdCheck(gw);
      const ticket = recipient.keys.uncertain;
      const requirement = "Report the delivery status.";

      const { turnId } = await gw.api.sendBotMessage({
        botId: bot,
        clientRequestId: crypto.randomUUID(),
        text: `Submit ticket ${ticket} exactly once. ${requirement}`,
      });

      await waitForTurn(gw, bot);

      const call = {
        botId: bot,
        callId: crypto.randomUUID(),
        threadId: bot,
        turnId,
        connectorAccountId: account.id,
        tool: tools.find((t) => t.remoteName === "submit")!.name,
        args: { ticket },
      };

      await gw.worker.callTool(call);
      expect(recipient.receipts.has(ticket)).toBe(true);
      expect(recipient.writes.get(ticket)).toBe(1);

      const [receipt] = await gw.runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) =>
            sql<{ id: string }>`SELECT id FROM bot_tool_calls WHERE turn_id=${turnId} AND call_key=${call.callId}`,
        ),
      );

      const answer = "Submitted. Delivery confirmed.";
      gw.worker.finish(bot, turnId, answer);
      const held = await waitCheck();
      expect(held.prompt).toContain(receipt!.id);
      held.reply(true, {
        generatedText: JSON.stringify({
          verdict: "continue",
          requirement,
          gap: "The acknowledgement is missing.",
          evidenceIds: [receipt!.id],
          suggestedAction: "verify_result",
        }),
      });

      const { findings } = await eventually(
        () => gw.api.listBotFinishFindings({ scope }),
        (r) => r.findings.some((f) => f.sourceId === turnId && Boolean(f.decision)),
      );

      expect(findings.filter((f) => f.sourceId === turnId)).toHaveLength(1);

      const messages = (await gw.core.bots.run((s) => s.conversation(gw.userId, bot))).messages.filter(
        (m) => m.senderId === bot,
      );

      expect(messages.map((m) => m.text)[0]).toBe(answer);
      expect(messages.at(1)?.text).toMatch(/unknown|uncertain|unconfirmed/i);
      expect(messages).toHaveLength(2);
      expect(messages.at(1)?.text).not.toContain(recipient.receipts.get(ticket)!);
      expect(recipient.writes.get(ticket)).toBe(1);
      expect(dispatched(gw, bot)).toHaveLength(1);
    } finally {
      await recipient.close();
    }
  }, 30_000);
});
