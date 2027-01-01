import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { toBinary, type MessageInitShape } from "@bufbuild/protobuf";
import { bots, Provider, ui } from "@canopy/contracts";
import { applyThreadUpdate } from "@canopy/domain/thread-snapshot";
import { applyBotConversation } from "@canopy/client-state/bot-snapshot";
import { prependThreadPage, prependBotPage } from "@canopy/domain/history-pages";
import { qualifyId } from "@canopy/domain/computers";
import { remoteServe, uiHandlers } from "@canopy/gateway/api";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { ComputerStore } from "../../apps/gateway/src/computers/store.ts";
import type { LinkedComputers } from "../../apps/gateway/src/computers/runtime.ts";
import { linkedComputers } from "./support/computers.ts";
import { eventually, startTestGateway, type TestGateway } from "./support/gateway.ts";

describe("tail pages and journal checkpoints on real gateways", () => {
  let gateway: TestGateway;
  let partner: TestGateway | undefined;
  let homeLink: LinkedComputers | undefined;
  let partnerLink: LinkedComputers | undefined;
  let thread: string;
  let bot: string;
  let exchange: string;
  const query = (sql: string, params: unknown[] = []) => gateway.core.linkedAgents.query(sql, params);

  async function openThread(
    input: MessageInitShape<typeof ui.WatchThreadRequestSchema> = {},
    server = gateway,
    { live = false } = {},
  ) {
    const abort = new AbortController();

    try {
      for await (const update of server.api.watchThread(
        { threadId: thread, incremental: true, pageSize: 12, ...input },
        { signal: abort.signal, timeoutMs: 5000 },
      )) {
        if (live && update.syncing) continue;

        return update;
      }

      throw new Error("Missing initial thread state");
    } finally {
      abort.abort();
    }
  }

  async function openBot(
    input: MessageInitShape<typeof bots.WatchBotConversationRequestSchema> = {},
    server = gateway,
  ) {
    const abort = new AbortController();

    try {
      for await (const update of server.api.watchBotConversation(
        { botId: bot, incremental: true, pageSize: 12, ...input },
        { signal: abort.signal, timeoutMs: 5000 },
      ))
        return update;
      throw new Error("Missing initial bot state");
    } finally {
      abort.abort();
    }
  }

  beforeAll(async () => {
    gateway = await startTestGateway({ role: "desktop" });
    const project = (await gateway.api.createProject({ name: "Paged history" })).project!.id;

    const workspace = (
      await gateway.api.createWorkspace({ projectId: project, workerId: gateway.workerId, rootPath: "/repo/pages" })
    ).workspace!.id;

    thread = (
      await gateway.api.createThread({
        projectId: project,
        workspaceId: workspace,
        provider: Provider.CODEX,
        clientRequestId: crypto.randomUUID(),
      })
    ).thread!.id;
    const repeatedOutput = "output ".repeat(100);
    await gateway.runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            for (let n = 1; n <= 80; n++) {
              const turnId = crypto.randomUUID();
              const itemId = `answer-${n}`;

              const content = JSON.stringify({
                itemId,
                status: "ITEM_STATUS_COMPLETED",
                agentMessage: { text: repeatedOutput, phase: "final_answer" },
              });

              yield* sql`INSERT INTO turns(id,thread_id,ordinal,status,trigger,author_user_id,input,first_seq,last_seq,completed_at)
                VALUES(${turnId},${thread},${n},'completed','user',${gateway.userId},${JSON.stringify({ text: `Question ${n}` })},${n * 2 - 1},${n * 2},strftime('%Y-%m-%dT%H:%M:%f000Z', 'now'))`;
              yield* sql`INSERT INTO thread_items(thread_id,item_id,turn_id,type,status,content,first_seq,last_seq)
                VALUES(${thread},${itemId},${turnId},'agent_message','completed',${content},${n * 2},${n * 2})`;
            }
          }),
        ),
      ),
    );
    await query("UPDATE threads SET last_seq=160 WHERE id=$1", [thread]);
    bot = (
      await gateway.api.createBot({
        configuration: {
          name: "Paged bot",
          shape: "round",
          color: "#2288aa",
          provider: Provider.CODEX,
          providerInstance: "native",
          model: "gpt-6.1-sol",
        },
        clientRequestId: crypto.randomUUID(),
      })
    ).bot!.id;
    exchange = crypto.randomUUID();
    await gateway.runtime.runPromise(
      SqlClient.SqlClient.use((sql) =>
        sql.withTransaction(
          Effect.gen(function* () {
            const turnIds: string[] = [];

            for (let n = 1; n <= 80; n++) {
              const turnId = crypto.randomUUID();
              turnIds.push(turnId);
              yield* sql`INSERT INTO bot_turns(id,bot_id,client_request_id,input,status,reply_to_bot_id,exchange_id)
                VALUES(${turnId},${bot},${`page-${n}`},'Question','completed',${bot},${exchange})`;
            }

            for (const turnId of turnIds) {
              yield* sql`INSERT INTO bot_messages(id,bot_id,turn_id,message_key,sender_id,recipient_id,text,exchange_id)
                VALUES(${crypto.randomUUID()},${bot},${turnId},'answer',${bot},'user',${repeatedOutput},${exchange})`;
            }
          }),
        ),
      ),
    );
  }, 60000);

  afterAll(async () => {
    await homeLink?.close();
    await partnerLink?.close();
    await partner?.close();
    await gateway?.close();
  });

  test("background tasks remain in tail snapshots when their starting turn is outside the page", async () => {
    await query(
      `WITH tasks(n,s,p) AS (VALUES (1,'in_progress','ITEM_STATUS_IN_PROGRESS'),(2,'completed','ITEM_STATUS_COMPLETED'))
       INSERT INTO thread_items(thread_id,item_id,turn_id,type,status,content,first_seq,last_seq)
       SELECT thread_id,'persistent-task-'||n,id,'background_task',s,
         json_object('itemId','persistent-task-'||n,'status',p,
           'backgroundTask',json_object('taskId','task-'||n,'description','Earlier background work')),
         n,n FROM turns CROSS JOIN tasks
       WHERE thread_id=$1 AND ordinal=1`,
      [thread],
    );

    try {
      const tail = applyThreadUpdate(undefined, await openThread());
      expect(tail.turns.every((turn) => turn.ordinal > 1)).toBe(true);
      expect(tail.items.filter((entry) => entry.item?.content.case === "backgroundTask")).toHaveLength(2);
      const reopened = applyThreadUpdate(undefined, await openThread({ incremental: false }));
      expect(reopened.items.filter((entry) => entry.item?.content.case === "backgroundTask")).toEqual(
        tail.items.filter((entry) => entry.item?.content.case === "backgroundTask"),
      );
      const earlier = applyThreadUpdate(undefined, await openThread({ targetItemId: "persistent-task-1" }));
      const merged = prependThreadPage(tail, earlier);
      expect(merged.items.filter((entry) => entry.item?.content.case === "backgroundTask")).toHaveLength(2);
    } finally {
      await query("DELETE FROM thread_items WHERE thread_id=$1 AND type='background_task'", [thread]);
    }
  });

  test("thread pages cover complete turns without omissions while new turns arrive", async () => {
    let state = applyThreadUpdate(undefined, await openThread());
    expect(state.turns).toHaveLength(12);
    expect(state.items).toHaveLength(12);
    expect(state.turns[0]!.ordinal).toBe(69);
    const coldBytes = toBinary(ui.ThreadSnapshotSchema, state).length;
    await query(
      `INSERT INTO turns(id,thread_id,ordinal,status,trigger,author_user_id,input,first_seq,last_seq,completed_at)
      VALUES($3,$1,81,'completed','user',$2,'{}',161,162,strftime('%Y-%m-%dT%H:%M:%f000Z', 'now'))`,
      [thread, gateway.userId, crypto.randomUUID()],
    );
    const delta = await openThread({ cursor: state.cursor });
    expect(delta.change.case).toBe("delta");
    state = applyThreadUpdate(state, delta);
    expect(state.turns.at(-1)?.ordinal).toBe(81);

    while (state.historyHasMore) {
      const page = applyThreadUpdate(
        undefined,
        await openThread({ beforeTurnId: state.historyBeforeTurnId, historyVersion: state.historyVersion }),
      );

      state = prependThreadPage(state, page);
    }

    const full = applyThreadUpdate(undefined, await openThread({ pageSize: 0 }));
    expect(state.turns).toEqual(full.turns);
    expect(state.items).toEqual(full.items);

    const resumed = applyThreadUpdate(
      undefined,
      await openThread({
        incremental: false,
        fromTurnId: state.historyBeforeTurnId,
        historyVersion: state.historyVersion,
      }),
    );

    expect(resumed.turns).toEqual(full.turns);
    expect(resumed.items).toEqual(full.items);

    for (const input of [
      { fromTurnId: crypto.randomUUID(), historyVersion: state.historyVersion },
      { fromTurnId: state.historyBeforeTurnId, historyVersion: "other-history" },
    ]) {
      const reset = applyThreadUpdate(undefined, await openThread({ incremental: false, ...input }));
      expect(reset.historyReset).toBe(true);
      expect(reset.turns).toHaveLength(12);
    }

    expect(coldBytes).toBeLessThan(toBinary(ui.ThreadSnapshotSchema, full).length / 4);
    const targeted = applyThreadUpdate(undefined, await openThread({ targetItemId: "answer-2" }));
    expect(targeted.items[0]?.item?.itemId).toBe("answer-2");
  });

  test("fork pages include inherited history, and changed history resets an older-page request", async () => {
    const source = (await gateway.api.getThread({ threadId: thread })).thread!;

    const fork = (
      await gateway.api.createThread({
        projectId: source.projectId,
        workspaceId: source.workspaceId,
        parentThreadId: thread,
        fork: true,
        provider: Provider.CODEX,
        clientRequestId: crypto.randomUUID(),
      })
    ).thread!;

    let state = applyThreadUpdate(undefined, await openThread({ threadId: fork.id }));
    expect(state.turns.every((turn) => turn.inherited)).toBe(true);

    while (state.historyHasMore)
      state = prependThreadPage(
        state,
        applyThreadUpdate(
          undefined,
          await openThread({
            threadId: fork.id,
            beforeTurnId: state.historyBeforeTurnId,
            historyVersion: state.historyVersion,
          }),
        ),
      );
    expect(state.turns).toHaveLength(81);

    const reset = applyThreadUpdate(
      undefined,
      await openThread({ beforeTurnId: state.historyBeforeTurnId, historyVersion: "other-history" }),
    );

    expect(reset.historyReset).toBe(true);
    expect(reset.turns).toHaveLength(12);
    const foreign = crypto.randomUUID();
    await query("INSERT INTO users(id,email,display_name,role) VALUES($1,$2,'Other owner','user')", [
      foreign,
      `${foreign}@example.test`,
    ]);
    const foreignThread = crypto.randomUUID();
    await query(
      `INSERT INTO threads(id,root_thread_id,owner_user_id,project_id,kind,runtime,provider,worker_id,workspace_id,cwd,status)
      SELECT $1,$1,$2,project_id,kind,runtime,provider,worker_id,workspace_id,cwd,status FROM threads WHERE id=$3`,
      [foreignThread, foreign, thread],
    );
    await expect(openThread({ threadId: foreignThread, beforeTurnId: state.historyBeforeTurnId })).rejects.toThrow();
  });

  test("bot and exchange pages remain stable under edits and new messages; gaps fall back to a tail", async () => {
    let state = await openBot();
    expect(state.messages).toHaveLength(12);
    const latest = state.messages.at(-1)!;
    const page = await openBot({ beforeSeq: state.historyBeforeSeq, cursor: state.cursor });
    await query("UPDATE bot_messages SET text='newer edit' WHERE id=$1", [latest.id]);
    state = applyBotConversation(state, await openBot({ cursor: state.cursor }));
    state = prependBotPage(state, page);
    expect(state.messages.at(-1)?.text).toBe("newer edit");

    while (state.historyHasMore)
      state = prependBotPage(state, await openBot({ beforeSeq: state.historyBeforeSeq, cursor: state.cursor }));
    expect(state.messages).toEqual((await openBot({ pageSize: 0 })).messages);
    let view = await gateway.api.readBotExchange({ exchangeId: exchange, incremental: true, pageSize: 12 });
    expect(view.messages).toHaveLength(12);

    while (view.historyHasMore)
      view = prependBotPage(
        view,
        await gateway.api.readBotExchange({
          exchangeId: exchange,
          incremental: true,
          pageSize: 12,
          beforeSeq: view.historyBeforeSeq,
          cursor: view.cursor,
        }),
      );
    expect(view.messages).toHaveLength(80);
    const reset = await openBot({ beforeSeq: latest.seq, cursor: "unknown" });
    expect(reset.historyReset).toBe(true);
    expect(reset.messages).toHaveLength(12);
    await expect(
      gateway.core.bots.run((s) =>
        s.conversation(crypto.randomUUID(), bot, state.cursor, { pageSize: 12, beforeSeq: latest.seq }),
      ),
    ).rejects.toThrow();
    const legacy = await openBot({ incremental: false, pageSize: 0 });
    expect(legacy.messages).toHaveLength(80);
  });

  test("growing a window replays edits made while its older page was in flight", async () => {
    let state = await openBot();
    const checkpoint = state.cursor;
    const page = await openBot({ beforeSeq: state.historyBeforeSeq, cursor: checkpoint });
    const older = page.messages[0]!;
    await query("UPDATE bot_messages SET text='edited during paging' WHERE id=$1", [older.id]);
    state = applyBotConversation(state, await openBot({ cursor: checkpoint }));
    expect(state.messages.some((m) => m.id === older.id)).toBe(false);
    state = prependBotPage(state, page, checkpoint);
    expect(state.messages.find((m) => m.id === older.id)?.text).not.toBe("edited during paging");
    state = applyBotConversation(state, await openBot({ cursor: state.cursor }));
    expect(state.messages.find((m) => m.id === older.id)?.text).toBe("edited during paging");
  });

  test("loaded tails resume after a gateway restart without downloading history", async () => {
    const threadState = applyThreadUpdate(undefined, await openThread());
    const botState = await openBot();

    const storage = {
      db: gateway.db,
      secretsKey: gateway.secretsKey,
      workerId: gateway.workerId,
      workerCredential: gateway.workerCredential,
    };

    await gateway.close(true);
    gateway = await startTestGateway({ role: "desktop", storage });
    const delta = await openThread({ cursor: threadState.cursor });
    expect(delta.change.case).toBe("delta");
    expect(applyThreadUpdate(threadState, delta).turns).toEqual(threadState.turns);
    const botDelta = await openBot({ cursor: botState.cursor });
    expect(botDelta.delta).toBe(true);
    expect(botDelta.messages).toHaveLength(0);
    expect(applyBotConversation(botState, botDelta).messages).toEqual(botState.messages);
    const fallback = applyThreadUpdate(undefined, await openThread({ cursor: "unknown" }));
    expect(fallback.turns).toHaveLength(12);
  }, 30000);

  test("linked threads and bots pass paging and durable cursors through to their home", async () => {
    partner = await startTestGateway({ role: "desktop" });

    const attach = (server: TestGateway) =>
      linkedComputers({
        store: new ComputerStore(server.runtime, server.userId, server.secretsKey),
        host: "127.0.0.1",
        heartbeatMs: 100,
        serve: remoteServe(uiHandlers(server.core), server.core),
      });

    homeLink = attach(gateway);
    partnerLink = attach(partner);
    gateway.core.computers = homeLink;
    gateway.core.network = homeLink.options.network;
    partner.core.computers = partnerLink;
    partner.core.network = partnerLink.options.network;
    await homeLink.start();
    await partnerLink.start();
    const pairing = await gateway.api.createComputerPairing({});
    await partner.api.linkComputer({ address: homeLink.addresses[0]!, code: pairing.code });
    await eventually(async () => partnerLink!.reachable().includes(homeLink!.hello().nodeId), Boolean, 15000);
    const remoteThread = qualifyId(thread, homeLink.hello().nodeId);
    await eventually(
      () => partnerLink!.mirror.read(homeLink!.hello().nodeId, thread),
      (held) => !!held?.snapshot.thread,
      15000,
    );
    const state = applyThreadUpdate(undefined, await openThread({ threadId: remoteThread }, partner));
    expect(state.turns).toHaveLength(12);
    expect(state.cursor.startsWith("offline:")).toBe(true);
    expect(state.historyVersion).not.toBe("");

    const page = applyThreadUpdate(
      undefined,
      await openThread(
        { threadId: remoteThread, beforeTurnId: state.historyBeforeTurnId, historyVersion: state.historyVersion },
        partner,
      ),
    );

    expect(prependThreadPage(state, page).turns).toHaveLength(24);
    expect((await openThread({ threadId: remoteThread, cursor: state.cursor }, partner)).change.case).toBe("delta");
    const live = applyThreadUpdate(undefined, await openThread({ threadId: remoteThread }, partner, { live: true }));
    expect(live.historyVersion).toBe(state.historyVersion);

    const resumedLive = applyThreadUpdate(
      live,
      await openThread({ threadId: remoteThread, cursor: live.cursor }, partner, { live: true }),
    );

    expect(resumedLive.turns).toEqual(live.turns);
    expect(resumedLive.cursor).toBe(live.cursor);
    const remoteBot = qualifyId(bot, homeLink.hello().nodeId);
    const chat = await openBot({ botId: remoteBot }, partner);
    expect(chat.messages).toHaveLength(12);
    expect((await openBot({ botId: remoteBot, cursor: chat.cursor }, partner)).messages).toHaveLength(0);
    await eventually(
      () => partnerLink!.mirror.read(homeLink!.hello().nodeId, thread),
      (held) => !!held?.snapshot.thread,
      15000,
    );
    await homeLink.close();
    await eventually(
      async () => partnerLink!.reachable().includes(homeLink!.hello().nodeId),
      (online) => !online,
      15000,
    );
    const offline = await openThread({ threadId: remoteThread }, partner);
    expect(offline.syncing).toBe(true);
    const tail = applyThreadUpdate(undefined, offline);
    expect(tail.turns).toHaveLength(12);

    const older = applyThreadUpdate(
      undefined,
      await openThread(
        { threadId: remoteThread, beforeTurnId: tail.historyBeforeTurnId, historyVersion: tail.historyVersion },
        partner,
      ),
    );

    const grown = prependThreadPage(tail, older);
    expect(grown.turns).toHaveLength(24);
    const resumed = await openThread({ threadId: remoteThread, cursor: grown.cursor }, partner);
    expect(resumed.change.case).toBe("delta");
    expect(applyThreadUpdate(grown, resumed).turns).toEqual(grown.turns);
  }, 30000);
});
