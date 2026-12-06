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
