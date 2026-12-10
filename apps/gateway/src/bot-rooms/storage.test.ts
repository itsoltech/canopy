import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { tempDirs } from "@canopy/testing";
import { ManagedRuntime } from "effect";
import { createSqliteSchema, createSqliteSchemaV12 } from "../../../../packages/db/src/sqlite-schema/index.ts";
import { upgradeSqliteSchema } from "../../../../packages/db/src/sqlite-schema/upgrade.ts";
import { createBotRoom, updateBotRoom, getBotRoom, listBotRooms, postBotRoomMessage, controlBotRoom } from "./index.ts";
import {
  claimRoomJobs,
  roomJobContext,
  settleRoomJob,
  consultRoomJob,
  readRoomAnswer,
  postRoomQuestion,
  requestRoomReply,
  sweepRoomJobs,
} from "./execution.ts";

const directory = tempDirs();
const id = () => crypto.randomUUID();

function fixture(memberCount = 3) {
  const path = join(directory("room-storage-"), "gateway.sqlite");
  using db = new Database(path, { create: true });
  createSqliteSchemaV12(db);

  const owner = id(),
    project = id(),
    a = id(),
    b = id(),
    c = id(),
    dm = id();

  db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,'test@example.test','Owner','user')").run(owner);
  db.query("INSERT INTO projects(id,name,slug,owner_user_id) VALUES(?,'Project','project',?)").run(project, owner);

  const add = db.query(
    "INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance) VALUES(?,?,?,'{}','codex','native')",
  );

  const memberIds = [a, b, c, ...Array.from({ length: memberCount - 3 }, id)];

  for (const bot of memberIds) add.run(bot, owner, bot);
  db.query(
    "INSERT INTO bot_turns(id,bot_id,client_request_id,input,status) VALUES(?,?,'prior','Private text','completed')",
  ).run(dm, a);
  upgradeSqliteSchema(db);

  return { owner, project, a, b, c, dm, path, memberIds };
}

test("upgrading preserves private work, bounds independent opinions and replays a frozen synthesis after restart", async () => {
  const { owner, a, b, c, dm, path } = fixture();
  let runtime = ManagedRuntime.make(sqliteLayer(path));

  try {
    const created = await runtime.runPromise(
      createBotRoom(
        owner,
        create(ui.CreateBotRoomRequestSchema, {
          memberBotIds: [a, b, c],
          name: "Review",
          clientRequestId: id(),
        }),
      ),
    );

    const roomId = created.room!.id;
    const target = { roomId, expectedEpoch: created.room!.epoch };

    const post = create(ui.PostBotRoomMessageRequestSchema, {
      ...target,
      mode: "synthesis",
      recipientBotIds: [a, b, a],
      leadBotId: c,
      text: "Compare this change",
      clientRequestId: id(),
    });

    const first = await runtime.runPromise(postBotRoomMessage(owner, post));
    const replay = await runtime.runPromise(postBotRoomMessage(owner, post));
    expect(replay.assignments.map((j) => j.id)).toEqual(first.assignments.map((j) => j.id));
    expect(first.entries.map((e) => e.text)).toEqual(["Compare this change"]);
    expect(first.assignments.map((j) => j.botId)).toEqual([a, b]);
    await expect(
      runtime.runPromise(
        postBotRoomMessage(owner, create(ui.PostBotRoomMessageRequestSchema, { ...post, text: "Other" })),
      ),
    ).rejects.toThrow("different content");
    await expect(runtime.runPromise(getBotRoom(id(), create(ui.GetBotRoomRequestSchema, { roomId })))).rejects.toThrow(
      "Group not found",
    );
    const tasks = await runtime.runPromise(claimRoomJobs(owner, 4));
    expect(tasks).toHaveLength(2);
    const one = tasks.find((j) => j.botId === a)!;
    const two = tasks.find((j) => j.botId === b)!;
    await runtime.runPromise(settleRoomJob(owner, one.id, { status: "completed", text: "A says ready" }));
    const packet = await runtime.runPromise(roomJobContext(owner, two.id));
    expect(packet.history.map((e) => e.text)).toEqual(["Compare this change"]);
    await runtime.runPromise(settleRoomJob(owner, two.id, { status: "completed", text: "B disagrees" }));
    await runtime.dispose();
    runtime = ManagedRuntime.make(sqliteLayer(path));
    const lead = await runtime.runPromise(claimRoomJobs(owner, 4));
    expect(lead.map((j) => j.role)).toEqual(["synthesis"]);
    expect((await runtime.runPromise(roomJobContext(owner, lead[0]!.id))).history.map((e) => e.text)).toEqual([
      "Compare this change",
      "A says ready",
      "B disagrees",
    ]);
    expect(await runtime.runPromise(claimRoomJobs(owner, 4))).toHaveLength(0);
    await runtime.runPromise(
      controlBotRoom(
        owner,
        create(ui.ControlBotRoomRequestSchema, {
          ...target,
          action: "stop_discussion",
          discussionId: one.discussionId,
          clientRequestId: id(),
        }),
      ),
    );
    await runtime.runPromise(settleRoomJob(owner, lead[0]!.id, { status: "completed", text: "Late synthesis" }));
    const stopped = await runtime.runPromise(getBotRoom(owner, create(ui.GetBotRoomRequestSchema, { roomId })));
    expect(stopped.discussions[0]?.status).toBe("stopped");
    expect(stopped.entries.map((e) => e.text)).toEqual(["Compare this change", "A says ready", "B disagrees"]);
    using db = new Database(path);
    expect(db.query("SELECT id,input FROM bot_turns").values()).toEqual([[dm, "Private text"]]);
  } finally {
    await runtime.dispose();
  }
});

test("consultation releases the lead, binds the owner's answer, and expires the second consultant without another round", async () => {
  const { owner, a, b, c, path } = fixture();
  const runtime = ManagedRuntime.make(sqliteLayer(path));

  try {
    const created = await runtime.runPromise(
      createBotRoom(
        owner,
        create(ui.CreateBotRoomRequestSchema, {
          memberBotIds: [a, b, c],
          name: "Release",
          clientRequestId: id(),
        }),
      ),
    );

    const target = { roomId: created.room!.id, expectedEpoch: created.room!.epoch };

    const question = await runtime.runPromise(
      postBotRoomMessage(
        owner,
        create(ui.PostBotRoomMessageRequestSchema, {
          ...target,
          mode: "consultation",
          leadBotId: a,
          recipientBotIds: [b, c],
          text: "Coordinate",
          clientRequestId: id(),
        }),
      ),
    );

    const root = question.discussions[0]!;
    const [lead] = await runtime.runPromise(claimRoomJobs(owner, 1));

    const call = id(),
      requests = [
        { botId: b, question: "Which branch?" },
        { botId: c, question: "Any risk?" },
      ];

    await runtime.runPromise(consultRoomJob(owner, lead!.id, call, root.id, requests));
    await runtime.runPromise(consultRoomJob(owner, lead!.id, call, root.id, requests));
    await expect(runtime.runPromise(consultRoomJob(owner, lead!.id, id(), root.id, requests))).rejects.toThrow(
      "no longer running",
    );
    const [consult] = await runtime.runPromise(claimRoomJobs(owner, 1));
    const entry = await runtime.runPromise(postRoomQuestion(owner, consult!.id, id(), "Please name the branch."));
    expect(await runtime.runPromise(readRoomAnswer(owner, consult!.id, entry))).toBeUndefined();
    await runtime.runPromise(
      postBotRoomMessage(
        owner,
        create(ui.PostBotRoomMessageRequestSchema, {
          ...target,
          mode: "note",
          quoteEntryId: entry,
          text: "dev",
          clientRequestId: id(),
        }),
      ),
    );
    expect(await runtime.runPromise(readRoomAnswer(owner, consult!.id, entry))).toEqual({ text: "dev" });
    await runtime.runPromise(settleRoomJob(owner, consult!.id, { status: "completed", text: "Use dev" }));
    await runtime.runPromise(sweepRoomJobs(owner, Date.parse(root.deadline)));

    const closed = await runtime.runPromise(
      getBotRoom(owner, create(ui.GetBotRoomRequestSchema, { roomId: target.roomId })),
    );

    expect(closed.discussions[0]?.missingBotIds).toEqual([c]);
    expect(closed.assignments.map((j) => [j.role, j.status])).toEqual([
      ["lead", "completed"],
      ["consult", "completed"],
      ["consult", "expired"],
      ["synthesis", "queued"],
    ]);
    const reset = create(ui.ControlBotRoomRequestSchema, { ...target, action: "reset", clientRequestId: id() });
    const next = await runtime.runPromise(controlBotRoom(owner, reset));
    expect((await runtime.runPromise(controlBotRoom(owner, reset))).room?.epoch).toBe(next.room?.epoch);
    expect(await runtime.runPromise(claimRoomJobs(owner, 4))).toEqual([]);
  } finally {
    await runtime.dispose();
  }
});

test("group work survives project and grant changes, but retiring a member fences in-flight work", async () => {
  const { owner, project, a, b, path } = fixture();
  const runtime = ManagedRuntime.make(sqliteLayer(path));

  try {
    using db = new Database(path);
    createSqliteSchema(db);
    const change = db.query("UPDATE bots SET configuration=? WHERE id=?");
    change.run(JSON.stringify({ projectScope: { allProjects: false, projectIds: [project] } }), a);
    change.run(JSON.stringify({ projectScope: { allProjects: false, projectIds: [] } }), b);
    db.query("INSERT INTO user_settings(user_id,settings,version) VALUES(?,?,1)").run(
      owner,
      JSON.stringify({ modules: { enabled: ["bots"] } }),
    );

    const created = await runtime.runPromise(
      createBotRoom(
        owner,
        create(ui.CreateBotRoomRequestSchema, {
          memberBotIds: [a, b],
          name: "Audit",
          clientRequestId: id(),
        }),
      ),
    );

    const target = { roomId: created.room!.id, expectedEpoch: created.room!.epoch };
    db.query("DELETE FROM projects WHERE id=?").run(project);

    const list = (projectId = "") =>
      runtime.runPromise(listBotRooms(owner, create(ui.ListBotRoomsRequestSchema, { projectId })));

    expect((await list()).rooms.map((r) => [r.id, r.projectId])).toEqual([[target.roomId, ""]]);
    expect((await list(project)).rooms).toEqual([]);
    db.query("UPDATE bot_rooms SET last_seq=? WHERE id=?").run(9007199254740992n, target.roomId);

    const send = () =>
      runtime.runPromise(
        postBotRoomMessage(
          owner,
          create(ui.PostBotRoomMessageRequestSchema, {
            ...target,
            mode: "opinions",
            recipientBotIds: [a],
            text: "Review",
            clientRequestId: id(),
          }),
        ),
      );

    const first = await send();
    const [job] = await runtime.runPromise(claimRoomJobs(owner, 1));
    expect(first.entries[0]!.sequence).toBe(9007199254740993n);
    expect((await runtime.runPromise(roomJobContext(owner, job!.id))).throughSeq).toBe(first.entries[0]!.sequence);
    change.run(JSON.stringify({ projectScope: { allProjects: false, projectIds: [] } }), a);
    change.run("{}", b);
    expect((await runtime.runPromise(roomJobContext(owner, job!.id))).history.map((e) => e.text)).toEqual(["Review"]);
    db.query("UPDATE bots SET archived_at=updated_at WHERE id=?").run(b);
    db.query("UPDATE bots SET archived_at=NULL WHERE id=?").run(b);
    await expect(runtime.runPromise(roomJobContext(owner, job!.id))).rejects.toThrow("no longer running");
    await runtime.runPromise(settleRoomJob(owner, job!.id, { status: "completed", text: "Stale result" }));
    const second = await send();
    expect(second.entries.map((e) => e.sequence)).toEqual([9007199254740993n, 9007199254740994n]);
    expect(second.assignments.find((j) => j.id === job!.id)?.status).toBe("cancelled");

    const older = await runtime.runPromise(
      getBotRoom(
        owner,
        create(ui.GetBotRoomRequestSchema, {
          roomId: target.roomId,
          beforeSequence: second.entries[1]!.sequence,
          limit: 1,
        }),
      ),
    );

    expect(older.entries.map((e) => e.id)).toEqual([first.entries[0]!.id]);
  } finally {
    await runtime.dispose();
  }
});

test("adding a member preserves the owner's history and starts the new audience with an empty transcript", async () => {
  const { owner, a, b, path } = fixture();
  const runtime = ManagedRuntime.make(sqliteLayer(path));

  try {
    const { room } = await runtime.runPromise(
      createBotRoom(
        owner,
        create(ui.CreateBotRoomRequestSchema, { name: "Group", memberBotIds: [a], clientRequestId: id() }),
      ),
    );

    const roomId = room!.id;

    const post = (expectedEpoch: number, recipient: string, text: string) =>
      runtime.runPromise(
        postBotRoomMessage(
          owner,
          create(ui.PostBotRoomMessageRequestSchema, {
            roomId,
            expectedEpoch,
            mode: "opinions",
            recipientBotIds: [recipient],
            text,
            clientRequestId: id(),
          }),
        ),
      );

    await post(room!.epoch, a, "For the original members");
    const [oldJob] = await runtime.runPromise(claimRoomJobs(owner, 1));

    const updated = await runtime.runPromise(
      updateBotRoom(
        owner,
        create(ui.UpdateBotRoomRequestSchema, {
          roomId,
          expectedEpoch: room!.epoch,
          name: "Group",
          memberBotIds: [a, b],
        }),
      ),
    );

    const ownerView = await post(updated.room!.epoch, b, "For the new members");
    expect(ownerView.entries.map((e) => e.text)).toEqual(["For the original members", "For the new members"]);
    await expect(runtime.runPromise(roomJobContext(owner, oldJob!.id))).rejects.toThrow("no longer running");
    const [currentJob] = await runtime.runPromise(claimRoomJobs(owner, 1));
    expect((await runtime.runPromise(roomJobContext(owner, currentJob!.id))).history.map((e) => e.text)).toEqual([
      "For the new members",
    ]);
  } finally {
    await runtime.dispose();
  }
});

test("independent opinions enqueue each addressed member once, up to the whole room", async () => {
  const { owner, memberIds, path } = fixture(32);
  const runtime = ManagedRuntime.make(sqliteLayer(path));

  try {
    const { room } = await runtime.runPromise(
      createBotRoom(
        owner,
        create(ui.CreateBotRoomRequestSchema, {
          memberBotIds: memberIds,
          name: "All reviewers",
          clientRequestId: id(),
        }),
      ),
    );

    const message = { roomId: room!.id, expectedEpoch: room!.epoch, text: "Which risks do you see?", mode: "opinions" };

    const send = (request: MessageInitShape<typeof ui.PostBotRoomMessageRequestSchema>) =>
      runtime.runPromise(
        postBotRoomMessage(
          owner,
          create(ui.PostBotRoomMessageRequestSchema, { ...message, clientRequestId: id(), ...request }),
        ),
      );

    const subset = memberIds.slice(1, 7);
    await expect(send({})).rejects.toThrow("Choose valid recipients");
    await expect(send({ recipientBotIds: [...subset, id()] })).rejects.toThrow("Choose valid recipients");

    for (const mode of ["synthesis", "consultation"]) {
      await expect(send({ mode, leadBotId: memberIds[0]!, recipientBotIds: subset })).rejects.toThrow(
        "Choose valid recipients",
      );
    }

    const request = { clientRequestId: id(), recipientBotIds: [...subset, subset[0]!.toUpperCase()] };
    const result = await send(request);
    expect(result.discussions.map((discussion) => discussion.recipientBotIds)).toEqual([subset]);
    expect(result.assignments.map((job) => job.botId)).toEqual(subset);
    const replay = await send(request);
    expect(replay.entries.map((entry) => entry.id)).toEqual([result.entries[0]!.id]);
    expect(replay.assignments.map((job) => job.id)).toEqual(result.assignments.map((job) => job.id));

    const full = await send({ recipientBotIds: memberIds });
    const discussionId = full.entries.at(-1)!.discussionId;
    expect(full.assignments.filter((job) => job.discussionId === discussionId).map((job) => job.botId)).toEqual(
      memberIds,
    );
    expect(await runtime.runPromise(claimRoomJobs(owner, 32))).toHaveLength(2);
  } finally {
    await runtime.dispose();
  }
});

test("a full room cannot let a later assignment overtake the same bot in another room", async () => {
  const { owner, a, b, c, path } = fixture();
  const runtime = ManagedRuntime.make(sqliteLayer(path));

  try {
    const createRoom = (name: string) =>
      runtime.runPromise(
        createBotRoom(
          owner,
          create(ui.CreateBotRoomRequestSchema, {
            memberBotIds: [a, b, c],
            name,
            clientRequestId: id(),
          }),
        ),
      );

    const first = (await createRoom("First")).room!;
    const second = (await createRoom("Second")).room!;

    const post = (room: ui.BotRoom, recipients: string[]) =>
      runtime.runPromise(
        postBotRoomMessage(
          owner,
          create(ui.PostBotRoomMessageRequestSchema, {
            roomId: room.id,
            expectedEpoch: room.epoch,
            mode: "opinions",
            recipientBotIds: recipients,
            text: "Review",
            clientRequestId: id(),
          }),
        ),
      );

    await post(first, [a, b]);
    const running = await runtime.runPromise(claimRoomJobs(owner, 4));
    expect(running.map((j) => j.botId)).toEqual([a, b]);
    await post(first, [c]);
    await post(second, [c]);
    expect(await runtime.runPromise(claimRoomJobs(owner, 4))).toEqual([]);
    await runtime.runPromise(settleRoomJob(owner, running[0]!.id, { status: "completed", text: "A finished" }));
    const next = await runtime.runPromise(claimRoomJobs(owner, 4));
    expect(next.map((j) => [j.roomId, j.botId])).toEqual([[first.id, c]]);
  } finally {
    await runtime.dispose();
  }
});

test("bot-to-bot replies wait for initial opinions, coalesce triggers, advance through_seq on claim, and respect budget", async () => {
  const { owner, a, b, c, path } = fixture();
  const runtime = ManagedRuntime.make(sqliteLayer(path));

  try {
    const { room } = await runtime.runPromise(
      createBotRoom(
        owner,
        create(ui.CreateBotRoomRequestSchema, {
          memberBotIds: [a, b, c],
          name: "Back and forth",
          clientRequestId: id(),
        }),
      ),
    );

    const target = { roomId: room!.id, expectedEpoch: room!.epoch };

    await expect(
      runtime.runPromise(
        postBotRoomMessage(
          owner,
          create(ui.PostBotRoomMessageRequestSchema, {
            ...target,
            mode: "opinions",
            recipientBotIds: [a, b],
            text: "Too many",
            maxFollowUpTurns: 25,
            clientRequestId: id(),
          }),
        ),
      ),
    ).rejects.toThrow("follow-up turns");

    await expect(
      runtime.runPromise(
        postBotRoomMessage(
          owner,
          create(ui.PostBotRoomMessageRequestSchema, {
            ...target,
            mode: "synthesis",
            leadBotId: c,
            recipientBotIds: [a, b],
            text: "No follow-ups in synthesis",
            maxFollowUpTurns: 2,
            clientRequestId: id(),
          }),
        ),
      ),
    ).rejects.toThrow("follow-up turns");

    const posted = await runtime.runPromise(
      postBotRoomMessage(
        owner,
        create(ui.PostBotRoomMessageRequestSchema, {
          ...target,
          mode: "opinions",
          recipientBotIds: [a, b, c],
          text: "Ask each other questions and answer them",
          maxFollowUpTurns: 2,
          clientRequestId: id(),
        }),
      ),
    );

    const discussionId = posted.discussions[0]!.id;
    const round0FirstTwo = await runtime.runPromise(claimRoomJobs(owner, 4));
    expect(round0FirstTwo.map((j) => [j.botId, j.role])).toEqual([
      [a, "opinion"],
      [b, "opinion"],
    ]);
    const [jobA, jobB] = round0FirstTwo;

    await expect(runtime.runPromise(requestRoomReply(owner, jobA!.id, id(), [a]))).rejects.toThrow("other current");
    const callA = id();
    expect(await runtime.runPromise(requestRoomReply(owner, jobA!.id, callA, [b]))).toEqual({
      status: "requested",
      bot_ids: [b],
    });
    expect(await runtime.runPromise(requestRoomReply(owner, jobA!.id, callA, [b]))).toEqual({
      status: "requested",
      bot_ids: [b],
    });
    await runtime.runPromise(settleRoomJob(owner, jobA!.id, { status: "completed", text: "A asks B" }));

    // C's initial opinion must be claimed before B's reply can start (phase barrier).
    const claimC = await runtime.runPromise(claimRoomJobs(owner, 4));
    expect(claimC.map((j) => [j.botId, j.role])).toEqual([[c, "opinion"]]);
    const [jobC] = claimC;

    // Both B and C request A (coalesced into one queued reply for A) and C also requests B (already queued).
    await runtime.runPromise(requestRoomReply(owner, jobB!.id, id(), [a]));
    await runtime.runPromise(settleRoomJob(owner, jobB!.id, { status: "completed", text: "B asks A" }));
    await runtime.runPromise(requestRoomReply(owner, jobC!.id, id(), [a, b]));
    await runtime.runPromise(settleRoomJob(owner, jobC!.id, { status: "completed", text: "C asks A and B" }));

    // Replies run sequentially: only one reply is claimed even when requesting limit 4.
    const firstReply = await runtime.runPromise(claimRoomJobs(owner, 4));
    expect(firstReply).toHaveLength(1);
    expect(firstReply[0]).toMatchObject({ botId: b, role: "reply" });
    const ctxB = await runtime.runPromise(roomJobContext(owner, firstReply[0]!.id));
    expect(ctxB.history.map((e) => e.text)).toEqual([
      "Ask each other questions and answer them",
      "A asks B",
      "B asks A",
      "C asks A and B",
    ]);
    expect(ctxB.replyToEntryIds).toHaveLength(2);
    // Budget is 2 and both B and A replies are already allocated, so remainingFollowUps is 0.
    expect(ctxB.remainingFollowUps).toBe(0);
    await expect(runtime.runPromise(requestRoomReply(owner, firstReply[0]!.id, id(), [a]))).rejects.toThrow("closed");
    await runtime.runPromise(
      settleRoomJob(owner, firstReply[0]!.id, { status: "completed", text: "B answers A and C" }),
    );

    const secondReply = await runtime.runPromise(claimRoomJobs(owner, 4));
    expect(secondReply).toHaveLength(1);
    expect(secondReply[0]).toMatchObject({ botId: a, role: "reply" });
    const ctxA = await runtime.runPromise(roomJobContext(owner, secondReply[0]!.id));
    // Claim-time through_seq includes B's reply!
    expect(ctxA.history.map((e) => e.text)).toEqual([
      "Ask each other questions and answer them",
      "A asks B",
      "B asks A",
      "C asks A and B",
      "B answers A and C",
    ]);
    expect(ctxA.replyToEntryIds).toHaveLength(2);
    expect(ctxA.remainingFollowUps).toBe(0);
    await runtime.runPromise(
      settleRoomJob(owner, secondReply[0]!.id, { status: "completed", text: "A answers B and C" }),
    );

    const done = await runtime.runPromise(
      getBotRoom(owner, create(ui.GetBotRoomRequestSchema, { roomId: target.roomId })),
    );

    expect(done.discussions.find((d) => d.id === discussionId)?.status).toBe("completed");
    expect(done.assignments.filter((j) => j.discussionId === discussionId && j.role === "reply")).toHaveLength(2);
  } finally {
    await runtime.dispose();
  }
});

test("a failed or zero-budget opinion never dispatches follow-up replies", async () => {
  const { owner, a, b, path } = fixture();
  const runtime = ManagedRuntime.make(sqliteLayer(path));

  try {
    const { room } = await runtime.runPromise(
      createBotRoom(
        owner,
        create(ui.CreateBotRoomRequestSchema, {
          memberBotIds: [a, b],
          name: "Guardrails",
          clientRequestId: id(),
        }),
      ),
    );

    const target = { roomId: room!.id, expectedEpoch: room!.epoch };
    await runtime.runPromise(
      postBotRoomMessage(
        owner,
        create(ui.PostBotRoomMessageRequestSchema, {
          ...target,
          mode: "opinions",
          recipientBotIds: [a],
          text: "Will fail",
          maxFollowUpTurns: 4,
          clientRequestId: id(),
        }),
      ),
    );

    const [job] = await runtime.runPromise(claimRoomJobs(owner, 2));
    await runtime.runPromise(requestRoomReply(owner, job!.id, id(), [b]));
    await runtime.runPromise(settleRoomJob(owner, job!.id, { status: "failed", text: "Boom" }));
    expect(await runtime.runPromise(claimRoomJobs(owner, 4))).toEqual([]);

    await runtime.runPromise(
      postBotRoomMessage(
        owner,
        create(ui.PostBotRoomMessageRequestSchema, {
          ...target,
          mode: "opinions",
          recipientBotIds: [a],
          text: "No follow-ups",
          maxFollowUpTurns: 0,
          clientRequestId: id(),
        }),
      ),
    );

    const [zeroJob] = await runtime.runPromise(claimRoomJobs(owner, 2));
    await expect(runtime.runPromise(requestRoomReply(owner, zeroJob!.id, id(), [b]))).rejects.toThrow("closed");
  } finally {
    await runtime.dispose();
  }
});
