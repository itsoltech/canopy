import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { Code, createClient, createRouterTransport } from "@connectrpc/connect";
import {
  InteractionKind,
  InteractionRequestSchema,
  WorkerLinkService,
  WorkerMessageSchema,
  ui,
  type InteractionRequest,
  type WorkerMessage,
} from "@canopy/contracts";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { MIN_WORKER_LINK_PROTOCOL, WORKER_LINK_PROTOCOL } from "@canopy/domain/release/protocol";
import { tempDir } from "@canopy/testing";
import { AsyncChannel } from "@canopy/transport";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { serviceTokenAuth } from "../src/api/auth.ts";
import { remoteServe } from "../src/api/routed.ts";
import { uiHandlers, uiRoutes } from "../src/api/ui-service.ts";
import { pendingThreadQuestions } from "../src/bots/thread-questions.ts";
import { matchTriggerEvents } from "../src/bots/trigger-matcher.ts";
import { GatewayCore } from "../src/core/core.ts";
import { coreAnswer } from "../src/core/core-interactions.ts";
import { settleTurnPermissions } from "../src/core/live-turn-permissions.ts";
import { gatewayRuntime } from "../src/runtime.ts";
import { GatewayStore } from "../src/store/index.ts";
import { threadRequestSnapshot } from "../src/store/thread-request-snapshot.ts";

const id = () => Bun.randomUUIDv7();

function seed() {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const store = yield* GatewayStore;
    const owner = yield* store.ensureUser("owner@example.test", "Owner");
    const { workerId, credential } = yield* store.addWorker({ name: "Worker", ownerUserId: owner });

    const project = id(),
      workspace = id(),
      parent = id(),
      threadId = id(),
      turnId = id();

    const bot = id(),
      run = id(),
      call = id(),
      observer = id(),
      trigger = id();

    yield* sql`INSERT INTO projects(id,name,owner_user_id,slug) VALUES(${project},'Project',${owner},'project')`;
    yield* sql`INSERT INTO project_workspaces(id,project_id,worker_id,root_path) VALUES(${workspace},${project},${workerId},'/repo')`;
    yield* sql`INSERT INTO threads(id,project_id,owner_user_id,kind,root_thread_id,runtime,provider,worker_id,workspace_id,cwd,parent_thread_id,depth,interaction_route)
      VALUES(${parent},${project},${owner},'main',${parent},'worker','claude',${workerId},${workspace},'/repo',NULL,0,'human'),
      (${threadId},${project},${owner},'side',${parent},'worker','claude',${workerId},${workspace},'/repo',${parent},1,'parent')`;

    for (const botId of [bot, observer])
      yield* sql`INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance)
        VALUES(${botId},${owner},${botId},'{}','codex','native')`;
    yield* sql`INSERT INTO bot_turns(id,bot_id,input,client_request_id,status) VALUES(${run},${bot},'Inspect','task','completed')`;
    yield* sql`INSERT INTO bot_tool_calls(id,turn_id,call_key,tool,arguments,status,result)
      VALUES(${call},${run},'start','{"source":"platform","name":"start_thread"}','{}','completed','{}')`;
    yield* sql`INSERT INTO turns(id,thread_id,ordinal,trigger,bot_call_id,hops,input,status,started_at,permission_mode)
      VALUES(${turnId},${threadId},1,'bot',${call},1,'{}','running',${new Date()},'ASK')`;
    yield* sql`INSERT INTO bot_started_threads(thread_id,bot_id) VALUES(${threadId},${bot})`;
    yield* sql`INSERT INTO bot_thread_watches(call_id,bot_id,target_thread_id,target_turn_id,hops,delivered)
      VALUES(${call},${bot},${threadId},${turnId},2,false)`;
    yield* sql`INSERT INTO bot_routines(id,bot_id,title,instructions,schedule_text,hops,kind,event,filter)
      VALUES(${trigger},${observer},'Watch','Notify','',1,'trigger','thread.needs_input',
      ${JSON.stringify({ scope: { project: [project] }, where: {}, exclude_own: true, coalesce_seconds: 1 })})`;
    yield* sql`INSERT INTO bot_trigger_scopes(trigger_id,owner_user_id,event,kind,ref_id)
      VALUES(${trigger},${owner},'thread.needs_input','project',${project})`;

    return { owner, workerId, credential, parent, threadId, turnId, bot };
  });
}

async function setup() {
  const file = join(tempDir("canopy-ssh-permissions-"), "gateway.sqlite");
  await bootstrapSqlite({ sqlitePath: file });
  const runtime = gatewayRuntime({ CANOPY_SQLITE_PATH: file, CANOPY_SECRETS_KEY: randomBytes(32).toString("base64") });
  const { owner, workerId, credential, threadId, turnId, parent, bot } = await runtime.runPromise(seed());
  const core = new GatewayCore({ runtime, instanceId: id(), userId: owner });
  const token = id();

  const api = createClient(
    ui.GatewayService,
    createRouterTransport(uiRoutes(core), {
      router: { interceptors: [serviceTokenAuth(token, owner)] },
    }),
  );

  const auth = { headers: { authorization: "Bearer " + token } };
  const sql = await runtime.runPromise(SqlClient.SqlClient);
  const channel = new AsyncChannel<WorkerMessage>();
  const worker = createClient(WorkerLinkService, createRouterTransport(core.link.routes));

  const stream = worker
    .connect(channel, { headers: { authorization: "Bearer " + credential } })
    [Symbol.asyncIterator]();

  channel.push(
    create(WorkerMessageSchema, {
      payload: {
        case: "hello",
        value: {
          workerId,
          journalId: id(),
          workerLinkProtocol: WORKER_LINK_PROTOCOL,
          minWorkerLinkProtocol: MIN_WORKER_LINK_PROTOCOL,
        },
      },
    }),
  );

  const prompt = () =>
    create(InteractionRequestSchema, {
      threadId,
      turnId,
      requestId: id(),
      itemId: id(),
      kind: InteractionKind.PERMISSION,
      toolName: "ssh_shell",
      requestJson: JSON.stringify({ command: "pwd", cwd: "/repo" }),
      expiresAt: timestampFromMs(Date.now() + 60_000),
    });

  const send = (request: InteractionRequest) =>
    channel.push(create(WorkerMessageSchema, { payload: { case: "interactionRequest", value: request } }));

  async function response() {
    for (;;) {
      const next = await stream.next();

      if (next.done) throw new Error("Worker stream closed before the permission response");

      if (next.value.payload.case === "interactionResponse") return next.value.payload.value;
    }
  }

  async function submit(request: InteractionRequest) {
    const subscription = core.hub.subscribeThread(threadId);

    try {
      send(request);

      for await (const update of subscription.updates)
        if (update.change.case === "interaction" && update.change.value.requestId === request.requestId)
          return update.change.value;
      throw new Error("Missing interaction");
    } finally {
      subscription.close();
    }
  }

  return {
    runtime,
    core,
    owner,
    threadId,
    turnId,
    parent,
    bot,
    sql,
    api,
    auth,
    prompt,
    send,
    response,
    submit,
    connected: async () => {
      expect((await stream.next()).value?.payload).toMatchObject({
        case: "welcome",
        value: { sshOwnerApprovalV1: true },
      });
    },
    async [Symbol.asyncDispose]() {
      channel.close();
      await core.link.shutdown();
      await stream.return?.();
      await runtime.dispose();
    },
  };
}

test("SSH on a parent-routed turn accepts only a direct owner decision and never replays it", async () => {
  await using f = await setup();
  await f.connected();
  const { api, auth, threadId, core } = f;
  const request = f.prompt();
  const { requestId } = request;
  expect(await f.submit(request)).toMatchObject({ status: "pending", routedTo: "human" });
  const answer = create(ui.AnswerInteractionRequestSchema, { requestId, allow: true });
  const denied = "Only the owner can answer this SSH request";

  await expect(core.answerInteraction(answer)).rejects.toThrow(denied);
  await expect(core.answerInteraction(answer, { id: f.bot })).rejects.toThrow(denied);
  await expect(core.answerInteraction(answer, { linkedBotId: f.bot + "~peer" })).rejects.toThrow(denied);
  await expect(coreAnswer(core, { threadId: f.parent }, answer)).rejects.toThrow(denied);
  await expect(api.answerInteraction({ ...answer, botThreadAccess: true }, auth)).rejects.toThrow(denied);
  await expect(api.answerInteraction({ ...answer, allowForSession: true }, auth)).rejects.toThrow("separate decision");
  await expect(api.answerInteraction({ ...answer, answerJson: '{"command":"changed"}' }, auth)).rejects.toThrow(
    "separate decision",
  );

  const linked = remoteServe(uiHandlers(core), core);
  const result = linked(ui.GatewayService.method.answerInteraction, answer, new AbortController().signal);
  await expect(result[Symbol.asyncIterator]().next()).rejects.toThrow(denied);

  expect(
    await f.runtime.runPromise(GatewayStore.use((store) => store.expireInteraction(requestId, threadId))),
  ).toBeUndefined();
  const snapshot = await f.runtime.runPromise(threadRequestSnapshot(f.owner, threadId));
  expect(snapshot?.snapshot.interactions).toMatchObject([{ requestId, requestJson: request.requestJson }]);
  expect((await api.answerInteraction(answer, auth)).interaction?.status).toBe("allowed");
  expect(await f.response()).toMatchObject({ requestId, allow: true, allowForSession: false, cancelled: false });

  for (const replay of [
    { ...request, cancelled: true },
    { ...request, requestId: requestId.toUpperCase(), requestJson: '{"command":"other"}' },
    { ...request, toolName: "thread_shell" },
  ]) {
    f.send(replay);
    expect(await f.response()).toMatchObject({ requestId: replay.requestId, cancelled: true, allow: false });
  }

  const other = { ...f.prompt(), toolName: "Bash" };
  await f.runtime.runPromise(GatewayStore.use((store) => store.recordInteraction(other)));
  await api.answerInteraction({ requestId: other.requestId, allow: true }, auth);
  expect(await f.response()).toMatchObject({ requestId: other.requestId, allow: true });
  f.send({ ...request, requestId: other.requestId });
  expect(await f.response()).toMatchObject({ requestId: other.requestId, cancelled: true, allow: false });
});

test("SSH stays out of bot cards, watches, triggers and Full access auto approvals while ordinary tools keep their routes", async () => {
  await using f = await setup();
  await f.connected();
  const { sql, runtime, core, threadId, turnId, owner, bot } = f;
  const ssh = f.prompt();
  expect((await f.submit(ssh)).routedTo).toBe("human");
  const ordinary = { ...f.prompt(), toolName: "thread_shell" };
  const local = await runtime.runPromise(GatewayStore.use((s) => s.recordInteraction(ordinary)));
  expect(local.routedTo).toBe("parent");
  const question = { ...f.prompt(), kind: InteractionKind.QUESTION };
  const form = await runtime.runPromise(GatewayStore.use((s) => s.recordInteraction(question)));
  expect(form.routedTo).toBe("parent");

  const cards = await core.bots.run((s) => s.threadApprovals(owner, bot, true));
  expect(cards.map((c) => c.id)).toEqual([ordinary.requestId]);
  expect(await core.bots.run((s) => s.threadApproval(owner, ssh.requestId))).toBeUndefined();
  const projected = await f.api.listThreadApprovals({ threadId }, f.auth);
  expect(projected.approvals.map((c) => c.id)).toEqual([ordinary.requestId]);
  const notices = await runtime.runPromise(sql<{ id: string }>`SELECT q.id ${pendingThreadQuestions(sql)}`);
  expect(notices.map((row) => row.id).sort()).toEqual([ordinary.requestId, question.requestId].sort());

  await runtime.runPromise(sql`UPDATE threads SET interaction_route='human' WHERE id=${threadId}`);
  const control = { ...f.prompt(), toolName: "ssh_shell_other" };
  await runtime.runPromise(GatewayStore.use((s) => s.recordInteraction(control)));
  expect(await runtime.runPromise(matchTriggerEvents(sql, owner, new Date()))).toBe(2);
  expect(
    await runtime.runPromise(
      sql`SELECT matched,events->0->'context'->>'request_id' AS request FROM bot_trigger_batches`,
    ),
  ).toEqual([{ matched: 1, request: control.requestId }]);

  await runtime.runPromise(sql`UPDATE turns SET permission_mode='FULL_ACCESS' WHERE id=${turnId}`);
  await settleTurnPermissions(core, threadId, turnId);
  const pending = await runtime.runPromise(GatewayStore.use((s) => s.pendingInteractions(threadId)));
  expect(pending.map((q) => q.requestId).sort()).toEqual([ssh.requestId, question.requestId].sort());
  await expect(f.api.answerInteraction({ requestId: ssh.requestId, allow: true }, f.auth)).rejects.toMatchObject({
    code: Code.FailedPrecondition,
  });
});

test("SSH expires on worker cancellation, stale turns, elapsed deadlines and duplicate pending IDs", async () => {
  await using f = await setup();
  await f.connected();
  const { sql, runtime, threadId, turnId } = f;
  const cancelled = f.prompt();
  expect((await f.submit(cancelled)).status).toBe("pending");
  f.send({ ...cancelled, cancelled: true });
  expect(await f.response()).toMatchObject({ requestId: cancelled.requestId, allow: false, cancelled: true });
  await expect(f.api.answerInteraction({ requestId: cancelled.requestId, allow: true }, f.auth)).rejects.toMatchObject({
    code: Code.FailedPrecondition,
  });
  const duplicate = f.prompt();
  expect((await f.submit(duplicate)).status).toBe("pending");
  f.send({ ...duplicate, requestJson: '{"command":"other"}' });
  expect(await f.response()).toMatchObject({ requestId: duplicate.requestId, allow: false, cancelled: true });

  for (const stale of [
    { ...f.prompt(), expiresAt: timestampFromMs(1) },
    { ...f.prompt(), turnId: id() },
  ]) {
    f.send(stale);
    expect(await f.response()).toMatchObject({ requestId: stale.requestId, allow: false, cancelled: true });
  }

  for (const mode of ["READ_ONLY", "FULL_AUTO", "FULL_ACCESS"]) {
    await runtime.runPromise(sql`UPDATE turns SET permission_mode=${mode} WHERE id=${turnId}`);
    const forbidden = f.prompt();
    f.send(forbidden);
    expect(await f.response()).toMatchObject({ requestId: forbidden.requestId, allow: false, cancelled: true });
  }

  await runtime.runPromise(
    sql`UPDATE turns SET status='queued', started_at=NULL, permission_mode='ACCEPT_EDITS' WHERE id=${turnId}`,
  );
  await runtime.runPromise(sql`INSERT INTO worker_commands(id,worker_id,thread_id,turn_id,kind,payload,status,expires_at)
    SELECT ${id()},worker_id,id,${turnId},'startTurn',x'','delivered',${new Date(Date.now() + 60_000)} FROM threads WHERE id=${threadId}`);
  const starting = f.prompt();
  expect((await f.submit(starting)).status).toBe("pending");
  await runtime.runPromise(sql`UPDATE turns SET status='failed' WHERE id=${turnId}`);
  await expect(f.api.answerInteraction({ requestId: starting.requestId, allow: true }, f.auth)).rejects.toMatchObject({
    code: Code.FailedPrecondition,
  });
  expect(await runtime.runPromise(GatewayStore.use((s) => s.pendingInteractions(threadId)))).toEqual([]);
});
