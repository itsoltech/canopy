import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { copyFile } from "node:fs/promises";
import { create } from "@bufbuild/protobuf";
import { AgentToolCallSchema, bots, ui, computerLink as link } from "@canopy/contracts";
import { sqliteLayer } from "@canopy/db/sqlite-client";
import { qualifyId, REMOTE_BOTS, REMOTE_THREADS } from "@canopy/domain/computers";
import { tempDir } from "@canopy/testing";
import { Effect, Layer, ManagedRuntime, Schema } from "effect";
import { createSqliteSchema } from "../../packages/db/src/sqlite-schema/index.ts";
import { gatewayServices } from "../../apps/gateway/src/runtime.ts";
import { GatewayCore } from "../../apps/gateway/src/core/core.ts";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import { linkedMessage } from "../../apps/gateway/src/computers/remote.ts";
import { remoteServe, uiHandlers } from "@canopy/gateway/api";
import { linkedComputers } from "./support/computers.ts";
import { eventually } from "./support/gateway.ts";
import { SqlClient } from "effect/sql";
import { home as readHome } from "../../apps/gateway/src/api/routed-home.ts";
import { single } from "../../apps/gateway/src/api/routed-context.ts";
import { botHistoryResetStore } from "../../apps/gateway/src/bots/store-history-reset.ts";
import { coreState } from "../../apps/gateway/src/core/core-context.ts";
import { workerRecordRows } from "../../apps/gateway/src/api/worker-records.ts";
import { localProjectIds } from "../../apps/gateway/src/api/routed-config.ts";

const receipt = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      thread_id: Schema.String,
      turn_id: Schema.String,
      machine: Schema.String,
      target_kind: Schema.String,
    }),
  ),
);

function home(share = false) {
  const file = join(tempDir("canopy-linked-sqlite-"), "gateway.sqlite");
  const owner = crypto.randomUUID();
  const foreign = crypto.randomUUID();
  const key = Buffer.alloc(32);
  using db = new Database(file, { create: true });
  createSqliteSchema(db);
  const bot = crypto.randomUUID();
  const foreignBot = crypto.randomUUID();

  for (const [user, id] of [
    [owner, bot],
    [foreign, foreignBot],
  ] as const) {
    db.query("INSERT INTO users(id,email,display_name,role) VALUES(?,?, 'Owner','user')").run(
      user,
      user + "@test.local",
    );
    db.query(`INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance)
      VALUES(?,?,'test',?,'codex','native')`).run(
      id,
      user,
      JSON.stringify({ name: "Bot", provider: "PROVIDER_CODEX", providerInstance: "native" }),
    );
  }

  return () => {
    const runtime = ManagedRuntime.make(gatewayServices(key).pipe(Layer.provideMerge(sqliteLayer(file))));
    const core = new GatewayCore({ role: "desktop", runtime, instanceId: crypto.randomUUID(), userId: owner });
    const store = new ComputerStore(runtime, owner, key);

    const computers = linkedComputers({
      core,
      store,
      ...(share && { shared: {} }),
      host: "127.0.0.1",
      heartbeatMs: 100,
      serve: remoteServe(uiHandlers(core), core),
    });

    core.computers = computers;
    core.network = computers.options.network;

    return {
      core,
      file,
      bot,
      foreignBot,
      store,
      computers,
      close: async () => {
        await computers.close();
        core.secrets.stop();
        await core.diagnostics.stop();
        await runtime.dispose();
      },
    };
  };
}

async function offlineThread(store: ComputerStore) {
  const project = crypto.randomUUID();
  const worker = crypto.randomUUID();
  const workspace = crypto.randomUUID();
  const thread = crypto.randomUUID();
  await store.query("INSERT INTO projects(id,owner_user_id,name,slug) VALUES($1,$2,'Project','project')", [
    project,
    store.owner,
  ]);
  await store.query("INSERT INTO workers(id,owner_user_id,name,credential_hash) VALUES($1,$2,'Offline','unused')", [
    worker,
    store.owner,
  ]);
  await store.query("INSERT INTO project_workspaces(id,project_id,worker_id,root_path) VALUES($1,$2,$3,'/src')", [
    workspace,
    project,
    worker,
  ]);
  await store.query(
    `INSERT INTO threads(id,project_id,owner_user_id,root_thread_id,kind,runtime,provider,worker_id,workspace_id,cwd)
    VALUES($1,$2,$3,$1,'main','worker','codex',$4,$5,'/src')`,
    [thread, project, store.owner, worker, workspace],
  );

  return thread;
}

test("qualified agent destinations require a unique home of this owner, excluding callback-only origins", async () => {
  const { computers, core, store, bot, close } = home()();
  const direct = "a".repeat(64);
  const indirect = direct.slice(0, -1) + "b";
  const target = qualifyId(bot, direct);

  try {
    computers.options.heartbeatMs = 60_000;
    await computers.start();
    await store.query(
      `INSERT INTO computer_peers(owner_user_id,node_id,name,certificate,fingerprint)
       SELECT id,$1,'Other owner','','' FROM users WHERE id<>$2`,
      [direct, store.owner],
    );
    await expect(core.linkedAgents.peer(target)).rejects.toThrow("no longer linked");

    await store.query(
      `INSERT INTO computer_peers(owner_user_id,node_id,name,certificate,fingerprint,via_node_id,relay_role)
       VALUES ($1,$2,'Home','','',NULL,''), ($1,$3,'Origin','','',$2,'origin')`,
      [store.owner, direct, indirect],
    );
    expect(await core.linkedAgents.peer(target)).toBe(direct);
    await store.query("UPDATE computer_peers SET relay_role='both' WHERE owner_user_id=$1 AND node_id=$2", [
      store.owner,
      indirect,
    ]);
    await expect(core.linkedAgents.peer(target)).rejects.toThrow("no longer linked");
  } finally {
    await close();
  }
});

test("linked replies pass a heartbeat waiting for the local SQLite writer", async () => {
  const a = home()();
  const b = home()();

  try {
    for (const { computers } of [a, b]) {
      // Send the heartbeat explicitly, with no background mirrors competing for the writer.
      computers.options.heartbeatMs = 60_000;
      computers.options.capabilities = [REMOTE_THREADS, REMOTE_BOTS];
      await computers.start();
    }

    const nodeA = a.computers.hello().nodeId;
    const nodeB = b.computers.hello().nodeId;
    const pairing = await a.computers.createPairing(false);
    await b.computers.pair(a.computers.addresses[0]!, pairing.code, false);

    for (const [store, peer] of [
      [a.store, nodeB],
      [b.store, nodeA],
    ] as const)
      expect(
        await eventually(
          async () => (await store.peer(peer))?.status,
          (s) => s === "connected",
        ),
      ).toBe("connected");
    await a.store.query("UPDATE computer_peers SET last_seen=NULL WHERE owner_user_id=$1 AND node_id=$2", [
      a.store.owner,
      nodeB,
    ]);

    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();

    const writer = a.core[coreState].actions.transaction(async () => {
      entered.resolve();
      await release.promise;
    });

    try {
      await Promise.race([entered.promise, writer]);
      // The reply follows this frame on the same ordered mTLS stream.
      b.computers.sendToPeer(nodeA, REMOTE_THREADS, { body: { case: "heartbeat", value: {} } });
      const request = create(bots.GetBotRequestSchema, { botId: b.bot });

      const result = await single<bots.GetBotResponse>(
        a.computers.remote(nodeB, ui.GatewayService.method.getBot, request, AbortSignal.timeout(3000)),
      );

      expect(result.bot?.id).toBe(b.bot);
    } finally {
      release.resolve();
      await writer;
    }

    expect(await eventually(async () => Boolean((await a.store.peer(nodeB))?.last_seen), Boolean)).toBe(true);
  } finally {
    await Promise.all([a.close(), b.close()]);
  }
}, 15_000);

test("pinned SQLite homes admit a linked bot turn for its owner and replay the same receipt after restart", async () => {
  const a = home()();
  const open = home();
  let b = open();

  try {
    await a.computers.start();
    await b.computers.start();
    const peer = b.computers.hello().nodeId;
    const pairing = await a.computers.createPairing(false);
    await b.computers.pair(a.computers.addresses[0]!, pairing.code, false);

    const connected = async () =>
      expect(
        await eventually(
          async () =>
            a.computers.reachable().includes(peer) && b.computers.reachable().includes(a.computers.hello().nodeId),
          Boolean,
          10000,
        ),
      ).toBe(true);

    await connected();

    const call = async (target: string, id: string, kind: "bot" | "thread" = "bot") => {
      const request = create(link.LinkedAgentCallSchema, {
        operation: "send",
        callId: id,
        actorId: a.bot,
        actorKind: "bot",
        hops: 1,
        argumentsJson: JSON.stringify({ target, target_kind: kind, prompt: "from another computer" }),
      });

      for await (const response of a.computers.remote(
        peer,
        link.LinkedAgentsService.method.callAgentBus,
        request,
        AbortSignal.timeout(5000),
      )) {
        return receipt(linkedMessage(link.LinkedAgentResultSchema, response).resultJson);
      }

      throw new Error("Missing linked agent receipt");
    };

    const offline = await offlineThread(b.store);
    await expect(call(offline, crypto.randomUUID(), "thread")).rejects.toThrow("The target worker is offline");
    expect(await b.store.query("SELECT id FROM turns WHERE thread_id=$1", [offline])).toHaveLength(0);

    const denied = crypto.randomUUID();
    await expect(call(b.foreignBot, denied)).rejects.toThrow("bot not found");
    expect(await b.store.query("SELECT id FROM bot_turns WHERE bot_id=$1", [b.foreignBot])).toHaveLength(0);
    expect(await b.store.query("SELECT call_id FROM computer_agent_calls WHERE call_id=$1", [denied])).toHaveLength(0);
    const id = crypto.randomUUID();
    const admitted = await call(b.bot, id);
    expect(admitted.thread_id).toBe(qualifyId(b.bot, peer));
    await b.close();
    b = open();
    await b.computers.start();
    expect(b.computers.hello().nodeId).toBe(peer);
    await connected();
    expect(await call(b.bot, id)).toEqual(admitted);
    const turns = await b.store.query<{ id: string }>("SELECT id FROM bot_turns WHERE bot_id=$1", [b.bot]);
    expect(turns).toHaveLength(1);
    expect(qualifyId(turns[0]!.id, peer)).toBe(admitted.turn_id);
    expect(
      await b.store.query("SELECT call_id FROM computer_agent_calls WHERE call_id=$1 AND owner_user_id=$2", [
        id,
        b.store.owner,
      ]),
    ).toHaveLength(1);
  } finally {
    await Promise.all([a.close(), b.close()]);
  }
}, 30000);

test("linked read_thread pins a full message to the home transcript revision", async () => {
  const a = home()();
  const b = home()();

  try {
    for (const { computers } of [a, b]) {
      // Cursor reads use normal link timing. The fixture's fast reconnect clock expires after 400 ms.
      delete computers.options.heartbeatMs;
      await computers.start();
    }

    const peer = b.computers.hello().nodeId;
    const origin = a.computers.hello().nodeId;
    const pairing = await a.computers.createPairing(false);
    await b.computers.pair(a.computers.addresses[0]!, pairing.code, false);
    expect(
      await eventually(
        async () => a.computers.reachable().includes(peer) && b.computers.reachable().includes(origin),
        Boolean,
      ),
    ).toBe(true);
    const caller = await offlineThread(a.store);
    const target = await offlineThread(b.store);
    const text = "a".repeat(8192) + "📎";
    await b.store.query(
      `INSERT INTO thread_items(thread_id,item_id,type,status,content,first_seq,last_seq)
       VALUES($1,$2,'agent_message','in_progress',$3,9007199254740993,9007199254740993)`,
      [target, crypto.randomUUID(), JSON.stringify({ agentMessage: { text } })],
    );

    const read = async (message_cursor?: string, after_seq?: string) =>
      a.core.bus.handle(
        create(AgentToolCallSchema, {
          callId: crypto.randomUUID(),
          threadId: caller,
          toolName: "read_thread",
          argumentsJson: JSON.stringify({ thread_id: qualifyId(target, peer), message_cursor, after_seq }),
        }),
      );

    const transcript = await read();
    expect(transcript.isError, transcript.content).toBe(false);
    const { entries, nextSeq } = JSON.parse(transcript.resultJson);
    expect(nextSeq).toBe("9007199254740993");
    expect(entries[0].seq).toBe(nextSeq);
    expect(JSON.parse((await read(undefined, nextSeq)).resultJson).entries).toEqual([]);
    const cursor = entries[0].message_cursor;
    const first = await read(cursor);
    expect(first.isError, first.content).toBe(false);
    const page = JSON.parse(first.resultJson);
    expect(page.text).toBe("a".repeat(8192));
    expect(JSON.parse((await read(page.next_cursor)).resultJson)).toEqual({ text: "📎", next_cursor: null });

    await b.store.query(
      "UPDATE thread_items SET last_seq=last_seq+1, status='completed', content=$1 WHERE thread_id=$2",
      [JSON.stringify({ agentMessage: { text: text + "new" } }), target],
    );
    const stale = await read(page.next_cursor);
    expect(stale.isError).toBe(true);
    expect(stale.content).toContain("Message unavailable");
  } finally {
    await Promise.all([a.close(), b.close()]);
  }
}, 15000);

test("the opt-in covers a linked bot exchange and its authenticated return but excludes a linked thread send", async () => {
  const a = home()();
  const b = home()();

  try {
    await a.computers.start();
    await b.computers.start();
    const peer = b.computers.hello().nodeId;
    const pairing = await a.computers.createPairing(false);
    await b.computers.pair(a.computers.addresses[0]!, pairing.code, false);
    expect(
      await eventually(
        async () =>
          a.computers.reachable().includes(peer) && b.computers.reachable().includes(a.computers.hello().nodeId),
        Boolean,
      ),
    ).toBe(true);

    for (const endpoint of [a, b])
      await endpoint.store.query(
        "UPDATE bots SET configuration=json_set(configuration,'$.trustedRunPermissions',json('true')) WHERE id=$1",
        [endpoint.bot],
      );

    const args = { bot_id: qualifyId(b.bot, peer), text: "Confirm the exchange." };

    const call = await a.core.bots.run((s) =>
      Effect.gen(function* () {
        yield* s.enqueue(a.store.owner, a.bot, "Ask the recipient.", crypto.randomUUID());
        const turn = (yield* s.claim(a.store.owner))!;

        const send = yield* s.planCall(
          turn,
          "send",
          { name: "send_bot_message", source: "platform", parameters: {}, description: "" },
          args,
        );

        yield* s.finish(turn, "completed", "");

        return send;
      }),
    );

    await a.core.linkedAgents.send(peer, "send", { kind: "bot", id: a.bot, name: "Sender", hops: 1 }, call.id, {
      target: b.bot,
      target_kind: "bot",
      prompt: args.text,
      notify: true,
    });
    const incoming = (await b.core.bots.run((s) => s.claim(b.store.owner)))!;
    expect((await b.core.bots.run((s) => s.memoryAccess(b.store.owner, incoming))).ownerAccess).toBe(true);
    await b.core.bots.run((s) => s.finish(incoming, "completed", "Confirmed."));
    await b.core.linkedAgents.tick();

    const report = (await a.core.bots.run((s) => s.claim(a.store.owner)))!;
    expect(report.client_request_id).toStartWith("report:");
    const canManage = async () => (await a.core.bots.run((s) => s.memoryAccess(a.store.owner, report))).ownerAccess;
    expect(await canManage()).toBe(true);

    const followup = await a.core.bots.run((s) => s.planCall(report, "followup", call.tool, args));
    await a.core.linkedAgents.send(
      peer,
      "send",
      { kind: "bot", id: a.bot, name: "Sender", hops: report.hops + 1 },
      followup.id,
      { target: b.bot, target_kind: "bot", prompt: "Check the standing instructions.", notify: true },
    );
    const answer = "Private standing instructions from the recipient.";
    await b.core.bots.run((s) =>
      Effect.gen(function* () {
        const turn = (yield* s.claim(b.store.owner))!;
        expect(turn.exchange_id).toBe(followup.id);
        yield* s.planCall(
          turn,
          "preference",
          {
            name: "get_canopy_preference",
            source: "platform",
            parameters: {},
            description: "",
            ownerAccessRequired: true,
          },
          { path: "appearance.theme" },
        );
        yield* s.checkpoint(turn, [{ role: "assistant", text: answer }]);
        yield* s.finish(turn, "completed", answer);
      }),
    );
    expect(
      await b.store.query(
        "SELECT m.text FROM bot_messages m JOIN bot_turns t ON t.id=m.turn_id WHERE t.exchange_id=$1 AND t.checkpoint->>'ownerContext'=1 AND m.message_key='answer'",
        [followup.id],
      ),
    ).toEqual([{ text: answer }]);
    await b.store.query(
      "UPDATE bots SET configuration=json_set(configuration,'$.trustedRunPermissions',json('false')) WHERE id=$1",
      [b.bot],
    );
    await b.core.linkedAgents.tick();
    expect(
      await b.store.query("SELECT report_status FROM computer_agent_calls WHERE call_id=$1 AND direction='incoming'", [
        followup.id,
      ]),
    ).toEqual([{ report_status: "dropped" }]);
    expect(
      await a.store.query(
        "SELECT id FROM bot_turns WHERE bot_id=$1 AND exchange_id=$2 AND client_request_id LIKE 'report:%'",
        [a.bot, followup.id],
      ),
    ).toEqual([]);
    await b.store.query(
      "UPDATE bots SET configuration=json_set(configuration,'$.trustedRunPermissions',json('true')) WHERE id=$1",
      [b.bot],
    );

    const unrelated = await offlineThread(a.store);
    await a.core.linkedAgents.send(
      peer,
      "send",
      { kind: "thread", id: unrelated, name: "Unrelated thread", hops: 1 },
      crypto.randomUUID(),
      { target: b.bot, target_kind: "bot", prompt: "Can this thread manage skills?", notify: false },
    );
    const fromThread = (await b.core.bots.run((s) => s.claim(b.store.owner)))!;
    expect((await b.core.bots.run((s) => s.memoryAccess(b.store.owner, fromThread))).ownerAccess).toBe(false);

    await a.store.remove(peer, true);
    expect(await canManage()).toBe(false);
  } finally {
    await Promise.all([a.close(), b.close()]);
  }
}, 30_000);

test("routed configuration reads see uncommitted project IDs and exact remote worker revisions", async () => {
  const b = home(true)();
  const project = crypto.randomUUID();
  const worker = crypto.randomUUID();
  const revision = 9007199254740993n;

  try {
    await b.computers.start();
    await expect(
      b.core[coreState].actions.transaction(async () => {
        await b.store.query(
          "INSERT INTO config_items(owner_user_id,kind,global_id,local_id,revision) VALUES($1,'project',$2,$2,1)",
          [b.store.owner, project],
        );
        await b.store.query(
          "UPDATE bots SET configuration=json_set(configuration,'$.name','During admission') WHERE id=$1",
          [b.bot],
        );
        expect((await b.core.bots.get(b.bot)).configuration?.name).toBe("During admission");
        const name = { value: "Laptop", hlc: "1.0", prev: "" };
        await b.store.query(
          "INSERT INTO config_items(owner_user_id,kind,global_id,home_node_id,fields,revision) VALUES($1,'worker',$2,$3,$4,$5)",
          [b.store.owner, worker, "f".repeat(64), JSON.stringify({ name }), revision],
        );
        expect((await localProjectIds(b.core)).has(project)).toBe(true);
        const record = (await workerRecordRows(b.core)).find((r) => r.global_id === worker);
        expect(record?.fields["name"]).toEqual(name);
        expect(record?.revision).toBe(revision.toString());
        throw new Error("cancel configuration admission");
      }),
    ).rejects.toThrow("cancel configuration admission");
    expect((await b.core.bots.get(b.bot)).configuration?.name).toBe("Bot");
    expect((await localProjectIds(b.core)).has(project)).toBe(false);
    expect(await workerRecordRows(b.core)).toHaveLength(0);
  } finally {
    await b.close();
  }
});

async function summarize(b: ReturnType<ReturnType<typeof home>>, summary: string) {
  return b.store.runtime.runPromise(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        const store = botHistoryResetStore(sql);
        const job = yield* store.begin(b.store.owner, b.bot, "session-reset");
        yield* store.commit(b.store.owner, job.resetId, summary);

        return job.resetId;
      }),
    ),
  );
}

test("a reset replaces the linked chat, refuses an older page and survives an offline mirror", async () => {
  const a = home()();
  const open = home();
  let b = open();

  try {
    await b.core.bots.run((s) =>
      Effect.gen(function* () {
        yield* s.enqueue(b.store.owner, b.bot, "Retired owner message", "initial");
        const turn = yield* s.claim(b.store.owner);
        yield* s.finish(turn!, "completed", "Retired reply");
      }),
    );
    await a.computers.start();
    await b.computers.start();
    const peer = b.computers.hello().nodeId;
    const pairing = await a.computers.createPairing(false);
    await b.computers.pair(a.computers.addresses[0]!, pairing.code, false);
    const id = qualifyId(b.bot, peer);
    const mirror = async () => (await a.computers.botMirror.conversations(peer)).find((c) => c.bot?.id === id);

    const watch = async (cursor = "", beforeSeq = 0n) => {
      const request = create(bots.WatchBotConversationRequestSchema, {
        botId: id,
        cursor,
        beforeSeq,
        pageSize: 1,
        incremental: true,
      });

      for await (const response of readHome(
        a.core,
        peer,
        ui.GatewayService.method.watchBotConversation,
        request,
        AbortSignal.timeout(5000),
      ))
        return linkedMessage(bots.BotConversationSchema, response);
      throw new Error("Missing bot snapshot");
    };

    expect((await eventually(mirror, (c) => c?.messages.length === 2, 10000))?.messages.map((m) => m.text)).toEqual([
      "Retired owner message",
      "Retired reply",
    ]);
    const cached = await watch();
    expect(cached.historyHasMore).toBe(true);
    await b.close();
    b = open();
    expect(
      await eventually(
        async () => a.computers.reachable().includes(peer),
        (up) => !up,
      ),
    ).toBe(false);

    const reset = await summarize(b, "Decisions from the first session");
    const resumed = await b.core.bots.run((s) => s.conversation(b.store.owner, b.bot, cached.cursor));
    expect(resumed.delta).toBe(false);
    expect(resumed.bot?.historyGeneration).toBe(reset);
    expect(resumed.messages.map((m) => m.text)).toEqual(["Decisions from the first session"]);
    await expect(watch(resumed.cursor)).rejects.toThrow("refresh this conversation");
    // Hold A's background projection behind the home while the foreground request is retried.
    a.computers.setMirrorModules(create(ui.UserSettingsSchema, { version: 100n, modules: { enabled: ["threads"] } }));
    expect(a.computers.mirrorModules.bots.signal.aborted).toBe(true);
    await b.computers.start();
    expect(await eventually(async () => a.computers.reachable().includes(peer), Boolean, 10000)).toBe(true);
    expect((await mirror())?.bot?.historyGeneration).toBe("");

    const summaryRequest = create(bots.SummarizeBotConversationRequestSchema, {
      botId: id,
      requestId: "session-reset",
    });

    const summaries: string[] = [];

    for await (const response of readHome(
      a.core,
      peer,
      ui.GatewayService.method.summarizeBotConversation,
      summaryRequest,
      AbortSignal.timeout(5000),
    ))
      summaries.push(linkedMessage(bots.SummarizeBotConversationResponseSchema, response).summary);
    expect(summaries).toEqual(["Decisions from the first session"]);
    expect(await mirror()).toBeUndefined();
    a.computers.setMirrorModules(
      create(ui.UserSettingsSchema, { version: 101n, modules: { enabled: ["threads", "bots"] } }),
    );
    const page = await watch(cached.cursor, cached.historyBeforeSeq);
    expect(page.historyReset).toBe(true);
    expect(page.messages.map((m) => m.text)).toEqual(["Decisions from the first session"]);
    const current = await watch(cached.cursor);
    expect(current.delta).toBe(false);
    expect(current.bot?.historyGeneration).toBe(reset);
    const replay = await watch(current.cursor);
    expect(replay.delta).toBe(true);
    expect(replay.messages).toEqual([]);
    expect(
      (await eventually(mirror, (c) => c?.bot?.historyGeneration === reset, 10000))?.messages.map((m) => m.text),
    ).toEqual(["Decisions from the first session"]);
    await b.close();
    b = open();
    expect(
      await eventually(
        async () => a.computers.reachable().includes(peer),
        (up) => !up,
      ),
    ).toBe(false);
    const offline = await watch(cached.cursor);
    expect(offline.delta).toBe(false);
    expect(offline.bot?.historyGeneration).toBe(reset);
    expect(offline.messages.map((m) => m.text)).toEqual(["Decisions from the first session"]);
  } finally {
    await Promise.all([a.close(), b.close()]);
  }
}, 30000);

test("a restored home rejects a cursor from a different reset at the same clock revision", async () => {
  const open = home();
  let b = open();
  const backup = b.file + ".backup";

  try {
    await b.core.bots.run((s) =>
      Effect.gen(function* () {
        yield* s.enqueue(b.store.owner, b.bot, "A decision", "first");
        yield* s.finish((yield* s.claim(b.store.owner))!, "completed", "Recorded");
      }),
    );
    await b.close();
    await copyFile(b.file, backup);
    b = open();
    const before = await b.core.bots.run((s) => s.conversation(b.store.owner, b.bot, ""));
    await summarize(b, "First summary");
    const retired = await b.core.bots.run((s) => s.conversation(b.store.owner, b.bot, before.cursor));
    expect(retired.delta).toBe(false);
    await b.close();
    await copyFile(backup, b.file);
    b = open();
    await summarize(b, "Summary after restore");
    const restored = await b.core.bots.run((s) => s.conversation(b.store.owner, b.bot, retired.cursor));
    expect(restored.cursor.split(":").slice(0, 2)).toEqual(retired.cursor.split(":").slice(0, 2));
    expect(restored.delta).toBe(false);
    expect(restored.messages.map((m) => m.text)).toEqual(["Summary after restore"]);
  } finally {
    await b.close();
  }
});
