import { expect, test } from "bun:test";
import { dispatched, finishGateway, member, roomView, waitForTurn } from "./fixtures/bot-room-finish.ts";

test("replayed room question freezes its independent opinions before late material and Stop", async () => {
  const gw = await finishGateway();

  try {
    const qa = await member(gw, "Quality"),
      release = await member(gw, "Release"),
      lead = await member(gw, "Lead");

    const projectId = (await gw.api.createProject({ name: "Shipping" })).project!.id;

    const { room } = await gw.api.createBotRoom({
      projectId,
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
  } finally {
    await gw.close();
  }
}, 60_000);
