import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { Provider, UsageScope } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { tickReflection } from "../../apps/gateway/src/memory/reflection-job.ts";
import { memoryFor } from "../../apps/gateway/src/memory/store.ts";
import { eventually, failure, type ScriptedTestGateway } from "./support/gateway.ts";
import { openScriptedSqliteTestGateway, startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

const directory = tempDirs();
const model = "gpt-6-luna";

const options = {
  worker: {
    hello: { capabilities: ["generate_text"] },
    models: [{ provider: Provider.CODEX, profileId: "native", models: [{ id: model, efforts: ["low"] }] }],
  },
};

const settings = { provider: Provider.CODEX, profileId: "native", intervalMinutes: 60, reviewNotes: true };

const parse = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      notes: Schema.Array(Schema.Struct({ id: Schema.String, target: Schema.Boolean, title: Schema.String })),
    }),
  ),
);

async function configure(gw: ScriptedTestGateway) {
  await eventually(
    () => gw.api.getMemoryHabits({}),
    (s) => s.models.some((m) => m.model === model),
  );

  return gw.api.updateMemoryReflection({ settings });
}

async function seedScopes(gw: ScriptedTestGateway) {
  const { userId, workerId, api, runtime } = gw;
  const projectId = (await api.createProject({ name: "Notes" })).project!.id;
  await api.createWorkspace({ projectId, workerId, rootPath: "/repo" });
  const botId = Bun.randomUUIDv7();
  const account = Bun.randomUUIDv7();
  const route = Bun.randomUUIDv7();
  const conversationId = Bun.randomUUIDv7();
  const other = Bun.randomUUIDv7();
  const otherBot = Bun.randomUUIDv7();
  await runtime.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        yield* sql`INSERT INTO users(id,email,display_name,role) VALUES(${other},'foreign@localhost','Other','user')`;
        yield* sql`INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance)
      VALUES(${botId},${userId},'one','{"name":"Private"}','codex','native'),(${otherBot},${other},'two','{}','codex','native')`;
        yield* sql`INSERT INTO messenger_accounts(id,owner_user_id,name,external_id,credentials,enabled)
      VALUES(${account},${userId},'Channel','TTEST',X'',0)`;
        yield* sql`INSERT INTO bot_channel_routes(id,owner_user_id,bot_id,account_id) VALUES(${route},${userId},${botId},${account})`;
        yield* sql`INSERT INTO bot_channel_conversations(id,route_id,channel_id,thread_id,open_until)
      VALUES(${conversationId},${route},'CTEST','100.0',${new Date()})`;
      }),
    ),
  );
  const store = memoryFor(runtime);
  const draft = (title: string) => ({ title, body: "Shared deployment settings." });
  await store.save(other, { kind: "bot", botId: otherBot }, draft("Other owner"));
  await store.save(userId, { kind: "bot", botId }, draft("Private bot"));
  await store.save(userId, { kind: "conversation", botId, conversationId }, draft("Conversation"));
  await store.save(userId, { kind: "worker", projectId, workerId }, draft("Laptop"));
  const titles = Array.from({ length: 22 }, (_, i) => "Project " + i);

  for (const title of titles) await store.save(userId, { kind: "project", projectId }, draft(title));
  await store.save(userId, { kind: "project", projectId }, { ...draft("Sensitive"), aliases: ["password=example"] });

  return [...titles, "Private bot", "Conversation", "Laptop"];
}

test("a full review resumes after restart and never sends another scope, owner or sensitive note", async () => {
  const file = join(directory("memory-review-"), "gateway.sqlite");
  const key = randomBytes(32);
  let gw = await openScriptedSqliteTestGateway(file, key, options);
  const batches: string[][] = [];
  const observed: string[] = [];

  const listen = () =>
    gw.worker.handlers.set("generateText", (cmd, reply) => {
      if (!("prompt" in cmd)) return reply(false);
      const { notes } = parse(cmd.prompt.split("\n").at(-1));
      batches.push(notes.map((n) => n.title));

      const results = notes
        .filter((n) => n.target)
        .map(({ id, title }) => {
          observed.push(title);

          return { id, action: "keep" };
        });

      reply(true, {
        generatedText: JSON.stringify({ results }),
        consumedUsage: { model, scope: UsageScope.TURN, inputTokens: 10n },
      });
    });

  try {
    const expected = await seedScopes(gw);
    listen();
    await tickReflection(gw.core);
    expect(batches).toHaveLength(0);
    await configure(gw);
    const start = Date.now() + 1000;
    await tickReflection(gw.core, new Date(start));
    expect((await gw.api.getMemoryHabits({})).noteReview).toMatchObject({ state: "running", checked: 1 });
    await gw.close();
    gw = await openScriptedSqliteTestGateway(file, key, options, gw);
    listen();
    await eventually(
      () => gw.api.getMemoryHabits({}),
      (s) => s.models.some((m) => m.model === model),
    );

    for (let i = 1; i <= 9; i++) await tickReflection(gw.core, new Date(start + i * 30_000));
    const snapshot = await gw.api.getMemoryHabits({});
    expect(snapshot.noteReview).toMatchObject({ state: "completed", checked: 25, total: 26, skipped: 1, failed: 0 });
    expect(snapshot.usage).toMatchObject({ attempts: batches.length, inputTokens: BigInt(batches.length) * 10n });
    expect(observed.sort()).toEqual(expected.sort());

    for (const batch of batches) {
      if (batch.some((title) => title.startsWith("Project ")))
        expect(batch.every((title) => title.startsWith("Project "))).toBe(true);
      else expect(batch).toHaveLength(1);
    }

    const next = timestampDate(snapshot.noteReview!.nextRunAt!);
    await tickReflection(gw.core, new Date(+next - 1000));
    expect(observed).toHaveLength(expected.length);
    await tickReflection(gw.core, new Date(+next + 1000));
    expect(observed).toHaveLength(expected.length + 1);
  } finally {
    await gw.close();
  }
}, 30_000);

test("only owner review can change or delete a note, with live evidence and a matching revision", async () => {
  const gw = await startScriptedSqliteTestGateway(options);

  try {
    const { api, runtime, userId } = gw;
    const projectId = (await api.createProject({ name: "Release tools" })).project!.id;
    const scope = { kind: "project", projectId } as const;
    const store = memoryFor(runtime);

    const old = await store.save(userId, scope, {
      title: "Release",
      body: "Build 1",
      aliases: ["build"],
      pinned: true,
    });

    const repeated = await store.save(userId, scope, { title: "Repetition", body: "Report status. Report status." });
    const expired = await store.save(userId, scope, { title: "Freeze", body: "Block releases until 2025-01-01." });
    const replacement = await store.save(userId, scope, { title: "Release policy", body: "Build 2 replaces build 1." });
    await runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`UPDATE agent_memory_notes SET updated_at='2025-01-01T00:00:00.000000Z' WHERE id=${old.id}`,
      ),
    );
    const saved = await configure(gw);
    gw.worker.handlers.set("generateText", (cmd, reply) => {
      if (!("prompt" in cmd)) return reply(false);
      const { notes } = parse(cmd.prompt.split("\n").at(-1));
      const evidence = notes.find((n) => n.title === "Release policy")?.id;

      const results = notes
        .filter((n) => n.target)
        .map(({ id, title }) => {
          if (title === "Release")
            return { id, action: "update", reason: "The release policy changed.", body: "Build 2", evidence };

          if (title === "Repetition")
            return { id, action: "shorten", reason: "Repeated sentence.", body: "Report status." };

          if (title === "Freeze") return { id, action: "delete", reason: "The freeze ended.", expiresOn: "2025-01-01" };

          return { id, action: "keep" };
        });

      reply(true, { generatedText: JSON.stringify({ results }) });
    });
    await tickReflection(gw.core, new Date(Date.now() + 1000));
    const snapshot = await api.getMemoryHabits({});
    expect(snapshot.noteSuggestions).toHaveLength(3);
    const suggestion = (id: string) => snapshot.noteSuggestions.find((s) => s.note?.id === id)!;
    expect(suggestion(old.id).evidence?.id).toBe(replacement.id);
    expect((await api.listMemoryNotes({})).notes).toHaveLength(4);
    const request = (id: string) => ({ suggestionId: suggestion(id).id, expectedNoteRevision: 1, approve: true });
    const remove = request(expired.id);
    expect(await failure(api.resolveMemoryNoteSuggestion(remove))).toContain("Confirm deletion");
    await api.resolveMemoryNoteSuggestion({ ...remove, confirmDelete: true });
    await api.resolveMemoryNoteSuggestion({ ...request(repeated.id), approve: false });
    const update = { ...request(old.id), body: "Build 2 for production." };
    expect(await failure(api.resolveMemoryNoteSuggestion({ ...update, expectedNoteRevision: 2 }))).toContain(
      "suggestion changed",
    );
    await api.resolveMemoryNoteSuggestion(update);
    const { notes } = await api.listMemoryNotes({});
    expect(notes.find((n) => n.id === old.id)).toMatchObject({
      body: update.body,
      revision: 2,
      pinned: true,
      aliases: ["build"],
    });
    expect(notes.find((n) => n.id === repeated.id)?.body).toBe(repeated.body);
    expect(notes.find((n) => n.id === expired.id)).toBeUndefined();
    gw.worker.handlers.set("generateText", (cmd, reply) => {
      if (!("prompt" in cmd)) return reply(false);
      const { notes } = parse(cmd.prompt.split("\n").at(-1));

      const results = notes
        .filter((n) => n.target)
        .map(({ id, title }) =>
          title === "Repetition"
            ? { id, action: "shorten", reason: "Repeated sentence.", body: "Report status." }
            : { id, action: "keep" },
        );

      reply(true, { generatedText: JSON.stringify({ results }) });
    });
    const disabled = await api.updateMemoryReflection({ settings: { ...saved, reviewNotes: false } });
    await api.updateMemoryReflection({ settings: { ...disabled, reviewNotes: true } });
    // Re-enabling a completed review must pick up the changes on the next tick, even with an hour left.
    await tickReflection(gw.core, new Date(Date.now() + 30_000));
    const repeatedCheck = await api.getMemoryHabits({});
    expect(repeatedCheck.noteReview).toMatchObject({ state: "completed", checked: 3, failed: 0 });
    expect(repeatedCheck.noteSuggestions).toHaveLength(0);
  } finally {
    await gw.close();
  }
}, 20_000);

test("unsupported claims and stale sources cannot authorize changes, including while a worker is running", async () => {
  const gw = await startScriptedSqliteTestGateway(options);

  try {
    const { api, runtime, userId } = gw;
    const projectId = (await api.createProject({ name: "Deployment" })).project!.id;
    const store = memoryFor(runtime);
    const scope = { kind: "project", projectId } as const;
    const target = await store.save(userId, scope, { title: "Previous", body: "Build 1" });
    const evidence = await store.save(userId, scope, { title: "Newer", body: "Build 2 replaces build 1." });
    await runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`UPDATE agent_memory_notes SET updated_at=CASE WHEN id=${target.id}
          THEN '2025-01-01T00:00:00.000000Z' ELSE '2025-02-01T00:00:00.000000Z' END
          WHERE id IN (${target.id},${evidence.id})`,
      ),
    );
    const saved = await configure(gw);
    const start = Date.now() + 1000;

    async function check(hour: number) {
      await tickReflection(gw.core, new Date(start + hour * 3_610_000));

      return api.getMemoryHabits({});
    }

    const unsupported = JSON.stringify({
      results: [
        { id: "n1", action: "delete", reason: "Old note", expiresOn: "2025-01-01" },
        { id: "n2", action: "keep" },
      ],
    });

    gw.worker.handlers.set("generateText", (_, reply) => reply(true, { generatedText: unsupported }));
    const first = await check(0);
    expect(first.noteReview).toMatchObject({ failed: 2 });
    expect(first.noteSuggestions).toHaveLength(0);

    const answer = JSON.stringify({
      results: [
        { id: "n1", action: "update", reason: "Policy changed.", body: "Build 2", evidence: "n2" },
        { id: "n2", action: "keep" },
      ],
    });

    gw.worker.handlers.set("generateText", (_, reply) => reply(true, { generatedText: answer }));
    const [proposal] = (await check(1)).noteSuggestions;
    expect(proposal?.evidence?.id).toBe(evidence.id);
    const newest = await store.save(userId, scope, { title: "Current", body: "Build 3 replaces builds 1 and 2." });

    const replacement = JSON.stringify({
      results: [
        { id: "n1", action: "update", reason: "Policy changed again.", body: "Build 3", evidence: "n3" },
        { id: "n2", action: "keep" },
        { id: "n3", action: "keep" },
      ],
    });

    gw.worker.handlers.set("generateText", (_, reply) => reply(true, { generatedText: replacement }));
    const updated = (await check(2)).noteSuggestions;
    expect(updated).toHaveLength(1);
    expect(updated[0]?.evidence?.id).toBe(newest.id);

    const apply = (suggestionId: string, body: string) =>
      api.resolveMemoryNoteSuggestion({ suggestionId, expectedNoteRevision: 1, body, approve: true });

    expect(await failure(apply(proposal!.id, "Build 2"))).toContain("suggestion changed");
    await api.updateMemoryNote({
      noteId: newest.id,
      expectedRevision: 1,
      title: newest.title,
      body: "Use build 4.",
    });

    expect(await failure(apply(updated[0]!.id, "Build 3"))).toContain("suggestion changed");
    const started = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    gw.worker.handlers.set("generateText", async (_, reply) => {
      started.resolve();
      await resume.promise;
      reply(true, { generatedText: replacement });
    });
    const running = check(3);

    try {
      await started.promise;
      await api.updateMemoryReflection({ settings: { ...saved, reviewNotes: false } });
    } finally {
      resume.resolve();
    }

    const disabled = await running;
    expect(disabled.noteSuggestions).toHaveLength(0);
    expect(disabled.usage?.attempts).toBe(4);
    const later = await check(4);
    expect(later.usage?.attempts).toBe(4);
    expect((await api.listMemoryNotes({})).notes.find((n) => n.id === target.id)?.body).toBe("Build 1");
  } finally {
    await gw.close();
  }
}, 20_000);

const readHistory = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      history: Schema.Array(
        Schema.Struct({ id: Schema.String, target: Schema.String, author: Schema.String, text: Schema.String }),
      ),
    }),
  ),
);

const spawnedThread = Schema.decodeSync(
  Schema.fromJsonString(Schema.Struct({ thread_id: Schema.String, turn_id: Schema.String })),
);

async function waitTurn(gw: ScriptedTestGateway, id: string, state: string) {
  const read = () =>
    gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) =>
          sql<{
            status: string;
            provider_turn_ref: string | null;
          }>`SELECT status,provider_turn_ref FROM turns WHERE id=${id}`,
      ),
    );

  const rows = await eventually(read, ([turn]) => turn?.status === state && !!turn.provider_turn_ref);
  expect(rows[0]?.status).toBe(state);
}

async function startHistory(gw: ScriptedTestGateway, notify = false) {
  const { worker, api, workerId } = gw;
  worker.holdTurns = true;
  const projectId = (await api.createProject({ name: "Distribution" })).project!.id;
  const workspaceId = (await api.createWorkspace({ projectId, workerId, rootPath: "/repo" })).workspace!.id;

  const threadId = (await api.createThread({ projectId, workspaceId, provider: Provider.CODEX, title: "Delivery" }))
    .thread!.id;

  const send = async (text: string) => {
    const turnId = (await api.sendMessage({ threadId, text, clientRequestId: Bun.randomUUIDv7() })).turn!.id;
    await waitTurn(gw, turnId, "running");

    return turnId;
  };

  let turnId = await send("Check the delivery schedule.");

  const spawn = await worker.callTool({
    threadId,
    turnId,
    tool: "spawn_thread",
    args: { title: "Calendar", prompt: "Verify the delivery time.", notify },
  });

  expect(spawn.isError, spawn.content).toBe(false);
  const child = spawnedThread(spawn.content);
  await waitTurn(gw, child.turn_id, "running");

  if (notify) {
    worker.finish(threadId, turnId, "I delegated the calendar check.");
    await waitTurn(gw, turnId, "completed");
  }

  worker.finish(child.thread_id, child.turn_id, "I checked the calendar. Delivery starts at 9.");
  await waitTurn(gw, child.turn_id, "completed");

  if (notify) {
    const [report] = await eventually(
      () =>
        gw.runtime.runPromise(
          SqlClient.SqlClient.use(
            (sql) =>
              sql<{
                id: string;
              }>`SELECT id FROM turns WHERE thread_id=${threadId} AND trigger='agent_bus' AND status='running'`,
          ),
        ),
      (rows) => rows.length === 1,
    );

    expect(report).toBeDefined();
    turnId = report!.id;
    await waitTurn(gw, turnId, "running");
  }

  // The original note misstates a result the child produced before the save.
  const save = await worker.callTool({
    threadId,
    turnId,
    tool: "memory_save",
    args: { scope: "project", title: "Delivery", body: "Delivery starts at 8." },
  });

  expect(save.isError, save.content).toBe(false);
  worker.finish(threadId, turnId, "I reviewed the delivery schedule.");
  await waitTurn(gw, turnId, "completed");

  return { threadId, turnId, child, send, projectId };
}

test("history needs consent and binds the quote to a retained subagent reply, including archives", async () => {
  const gw = await startScriptedSqliteTestGateway(options);

  try {
    const { api, worker } = gw;
    const { threadId, child, send } = await startHistory(gw, true);
    const turn = await send("Delivery password=private-example");
    worker.finish(threadId, turn, "Delivery password=private-example");
    await waitTurn(gw, turn, "completed");
    await api.setThreadArchived({ threadId, archived: true });
    const saved = await configure(gw);
    expect(saved.reviewThreadHistory).toBe(false);
    let history: ReturnType<typeof readHistory>["history"] = [];
    let quote = "Fabricated quotation.";
    const body = "Delivery starts at 9.";
    worker.handlers.set("generateText", (cmd, reply) => {
      if (!("prompt" in cmd)) return reply(false);
      history = readHistory(cmd.prompt.split("\n").at(-1)).history;
      const source = history.find((m) => m.author === "subagent");

      reply(true, {
        generatedText: JSON.stringify({
          results: [
            source
              ? {
                  id: source.target,
                  action: "update",
                  reason: "The calendar confirms the time.",
                  body,
                  evidence: source.id,
                  quote,
                }
              : { id: "n1", action: "keep" },
          ],
        }),
      });
    });

    const check = async (hour: number) => {
      await tickReflection(gw.core, new Date(Date.now() + 1000 + hour * 3_610_000));

      return api.getMemoryHabits({});
    };

    expect((await check(0)).noteReview?.checked).toBe(1);
    expect(history).toEqual([]);
    await api.updateMemoryReflection({ settings: { ...saved, reviewThreadHistory: true } });
    const fabricated = await check(0);
    expect(history.map((m) => m.text).sort()).toEqual([
      "Check the delivery schedule.",
      "I checked the calendar. Delivery starts at 9.",
      "I delegated the calendar check.",
      "I reviewed the delivery schedule.",
    ]);
    expect(fabricated.noteReview?.failed).toBe(1);
    expect(fabricated.noteSuggestions).toHaveLength(0);
    quote = body;
    const [suggestion] = (await check(1)).noteSuggestions;
    expect(suggestion?.threadEvidence).toMatchObject({
      author: "subagent",
      title: "Calendar",
      archived: true,
      threadId: child.thread_id,
      turnId: child.turn_id,
      itemId: "msg-" + child.turn_id,
      excerpt: body,
    });
    await api.deleteThread({ threadId: child.thread_id });
    expect((await api.getMemoryHabits({})).noteSuggestions).toHaveLength(0);
    expect(
      await failure(
        api.resolveMemoryNoteSuggestion({ suggestionId: suggestion!.id, expectedNoteRevision: 1, body, approve: true }),
      ),
    ).toContain("suggestion changed");
    expect((await api.listMemoryNotes({})).notes[0]?.body).toBe("Delivery starts at 8.");
    // The deleted delegation can no longer link the notification to an earlier parent turn.
    history = [];
    expect((await check(2)).noteReview?.checked).toBe(1);
    expect(history.map((m) => m.text)).toEqual(["I reviewed the delivery schedule."]);
  } finally {
    await gw.close();
  }
}, 30_000);

test("later owner corrections are revalidated on receipt and approval even when the turn ID stays the same", async () => {
  const gw = await startScriptedSqliteTestGateway(options);

  try {
    const { api, worker, runtime } = gw;
    const { threadId, send } = await startHistory(gw);
    const turnId = await send("Delivery starts at 11 from now on.");
    worker.finish(threadId, turnId, "I have recorded the new time.");
    await waitTurn(gw, turnId, "completed");
    const saved = await configure(gw);
    const enabled = await api.updateMemoryReflection({ settings: { ...saved, reviewThreadHistory: true } });

    const replaceInput = (text: string) =>
      runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql`UPDATE turns SET input=json_set(input,'$.message',${text},'$.text',${text}) WHERE id=${turnId}`,
        ),
      );

    const corrected = "Delivery starts at 12 from now on.";
    const latest = "Delivery starts at 13 from now on.";
    let directReply: string | undefined;
    worker.handlers.set("generateText", async (cmd, reply) => {
      if (!("prompt" in cmd)) return reply(false);
      const { history } = readHistory(cmd.prompt.split("\n").at(-1));
      directReply = history.find((m) => m.author === "subagent")?.text;
      const source = history.find((m) => m.author === "owner" && m.text.includes("from now on"));

      if (!source) return reply(false);

      if (source.text.includes("11")) await replaceInput(corrected);

      const result = {
        id: source.target,
        action: "update",
        reason: "The owner changed the schedule.",
        body: source.text,
        evidence: source.id,
        quote: source.text,
      };

      reply(true, { generatedText: JSON.stringify({ results: [result] }) });
    });

    const check = async (hour: number) => {
      await tickReflection(gw.core, new Date(Date.now() + 1000 + hour * 3_610_000));

      return api.getMemoryHabits({});
    };

    const changedDuringReview = await check(0);
    expect(directReply).toBe("I checked the calendar. Delivery starts at 9.");
    expect(changedDuringReview.noteReview?.failed).toBe(1);
    expect(changedDuringReview.noteSuggestions).toHaveLength(0);
    const [suggestion] = (await check(1)).noteSuggestions;
    expect(suggestion?.threadEvidence).toMatchObject({
      author: "owner",
      title: "Delivery",
      threadId,
      turnId,
      itemId: "",
      excerpt: corrected,
    });
    expect(suggestion?.threadEvidence?.occurredAt).toBeDefined();
    await replaceInput(latest);
    expect((await api.getMemoryHabits({})).noteSuggestions).toHaveLength(0);
    expect(
      await failure(
        api.resolveMemoryNoteSuggestion({
          suggestionId: suggestion!.id,
          expectedNoteRevision: 1,
          body: corrected,
          approve: true,
        }),
      ),
    ).toContain("suggestion changed");
    const [replacement] = (await check(2)).noteSuggestions;
    expect(replacement?.threadEvidence?.excerpt).toBe(latest);
    expect(replacement?.id).not.toBe(suggestion!.id);
    await api.updateMemoryReflection({ settings: { ...enabled, reviewThreadHistory: false } });
    expect((await api.getMemoryHabits({})).noteSuggestions).toHaveLength(0);
    expect((await api.listMemoryNotes({})).notes[0]?.body).toBe("Delivery starts at 8.");
  } finally {
    await gw.close();
  }
}, 30_000);
