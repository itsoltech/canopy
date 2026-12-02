import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { toJsonString } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { tempDir } from "@canopy/testing";
import { Code, createClient } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { startSqliteTestGateway } from "./support/gateway-sqlite.ts";

test("plugin activity exposes completed local replies only when text is requested", async () => {
  const file = join(tempDir("canopy-plugin-activity-"), "gateway.sqlite");
  const gateway = await startSqliteTestGateway(file, randomBytes(32));
  const owner = gateway.userId;
  const foreignOwner = crypto.randomUUID();
  const project = crypto.randomUUID();
  const foreignProject = crypto.randomUUID();
  const thread = crypto.randomUUID();
  const side = crypto.randomUUID();
  const foreignThread = crypto.randomUUID();
  const bot = crypto.randomUUID();
  const turn = crypto.randomUUID();
  const sideTurn = crypto.randomUUID();
  const internalTurn = crypto.randomUUID();
  const rewoundTurn = crypto.randomUUID();
  const at = "2026-07-14T12:00:00.001000Z";
  const later = "2026-07-14T12:00:00.002000Z";
  const secret = "private content sentinel";
  const reply = "🙂".repeat(1024);
  const nativeReply = "The edge case is covered.";
  const sideReply = "I checked the second case.";

  try {
    await gateway.runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO users (id, email, display_name, role)
          VALUES (${foreignOwner}, 'other@test', 'Other', 'user')`;
        yield* sql`INSERT INTO projects (id, owner_user_id, name, slug)
          VALUES (${project}, ${owner}, 'Project', 'project'), (${foreignProject}, ${foreignOwner}, 'Other', 'other')`;
        yield* sql`INSERT INTO bots (id, owner_user_id, client_request_id, configuration, provider, provider_instance)
          VALUES (${bot}, ${owner}, 'activity-bot', '{"name":"Local bot"}', 'codex', 'native')`;
        yield* sql`INSERT INTO threads (id, root_thread_id, project_id, owner_user_id, kind, runtime, provider, status, title, last_seq)
          VALUES (${thread}, ${thread}, ${project}, ${owner}, 'main', 'gateway', 'anthropic', 'idle', ${secret}, 13),
            (${foreignThread}, ${foreignThread}, ${foreignProject}, ${foreignOwner}, 'main', 'gateway', 'anthropic', 'running', 'Other', 0)`;
        yield* sql`INSERT INTO threads (id, root_thread_id, parent_thread_id, project_id, owner_user_id, kind,
            depth, runtime, provider, status, last_seq)
          VALUES (${side}, ${thread}, ${thread}, ${project}, ${owner}, 'side', 1, 'gateway', 'anthropic', 'waiting_input', 1)`;
        yield* sql`INSERT INTO turns (id, thread_id, ordinal, status, trigger, input, last_seq)
          VALUES (${sideTurn}, ${side}, 1, 'running', 'provider', '{}', 1)`;
        yield* sql`INSERT INTO thread_items (thread_id, item_id, turn_id, type, status, content, first_seq, last_seq)
          VALUES (${side}, 'side-reply', ${sideTurn}, 'agent_message', 'completed',
            ${JSON.stringify({ agentMessage: { text: sideReply, phase: "commentary" } })}, 1, 1)`;
        yield* sql`INSERT INTO thread_events (thread_id, seq, event_id, origin, turn_id, kind, item_id, payload, occurred_at)
          VALUES (${side}, 1, ${crypto.randomUUID()}, 'worker', ${sideTurn}, 'item_completed', 'side-reply', '{}', ${later})`;
        yield* sql`INSERT INTO turns (id, thread_id, ordinal, status, trigger, input, last_seq, started_at, completed_at, usage)
          VALUES (${turn}, ${thread}, 1, 'completed', 'provider', '{}', 13, ${at}, ${later},
            '{"inputTokens":"9007199254740993","outputTokens":"6","cachedInputTokens":"2"}'),
            (${rewoundTurn}, ${thread}, 2, 'completed', 'provider', '{}', 10, ${at}, ${later}, NULL)`;
        yield* sql`INSERT INTO turns (id, thread_id, ordinal, status, trigger, input, hops, last_seq)
          VALUES (${internalTurn}, ${thread}, 3, 'completed', 'advisor_review', '{}', 1, 11)`;
        const rewind = crypto.randomUUID();
        yield* sql`INSERT INTO thread_rewinds (id, thread_id, owner_user_id, turn_id, client_request_id,
            status, source_provider_thread_id, command_id, completed_seq)
          VALUES (${rewind}, ${thread}, ${owner}, ${rewoundTurn}, 'rewind', 'completed', '', ${crypto.randomUUID()}, 10)`;
        yield* sql`UPDATE turns SET rewind_id = ${rewind} WHERE id = ${rewoundTurn}`;
        yield* sql`INSERT INTO thread_items (thread_id, item_id, turn_id, parent_item_id, type, status, content, first_seq, last_seq)
          VALUES
            (${thread}, 'prompt', ${turn}, NULL, 'user_message', 'completed',
              ${JSON.stringify({ userMessage: { text: secret } })}, 1, 1),
            (${thread}, 'command', ${turn}, NULL, 'command_execution', 'completed',
              ${JSON.stringify({ commandExecution: { command: secret, output: secret } })}, 2, 6),
            (${thread}, 'native', ${turn}, NULL, 'subagent', 'in_progress',
              ${JSON.stringify({ subagent: { agentType: "review", prompt: secret } })}, 3, 3),
            (${thread}, 'native-tool', ${turn}, 'native', 'tool_call', 'in_progress',
              ${JSON.stringify({ toolCall: { name: "Read", inputJson: secret, output: secret } })}, 4, 4),
            (${thread}, 'native-reply', ${turn}, 'native', 'agent_message', 'completed',
              ${JSON.stringify({ agentMessage: { text: nativeReply } })}, 5, 5),
            (${thread}, 'finished-native', ${turn}, NULL, 'subagent', 'completed',
              ${JSON.stringify({ subagent: { agentType: "explore", result: secret } })}, 7, 7),
            (${thread}, 'reply', ${turn}, NULL, 'agent_message', 'completed',
              ${JSON.stringify({ agentMessage: { text: reply + " more", phase: "final_answer" } })}, 8, 8),
            (${thread}, 'streaming', ${turn}, NULL, 'agent_message', 'in_progress',
              ${JSON.stringify({ agentMessage: { text: secret } })}, 9, 9),
            (${thread}, 'rewound', ${rewoundTurn}, NULL, 'agent_message', 'completed',
              ${JSON.stringify({ agentMessage: { text: secret } })}, 10, 10),
            (${thread}, 'internal', ${internalTurn}, NULL, 'agent_message', 'completed',
              ${JSON.stringify({ agentMessage: { text: secret } })}, 11, 11),
            (${thread}, 'new-input-1', ${turn}, NULL, 'user_message', 'completed',
              ${JSON.stringify({ userMessage: { text: secret } })}, 12, 12),
            (${thread}, 'new-input-2', ${turn}, NULL, 'user_message', 'completed',
              ${JSON.stringify({ userMessage: { text: secret } })}, 13, 13)`;

        const events = [
          ["prompt", "item_completed"],
          ["command", "item_started"],
          ["native", "item_started"],
          ["native-tool", "item_started"],
          ["native-reply", "item_completed"],
          ["command", "item_completed"],
          ["finished-native", "item_completed"],
          ["reply", "item_completed"],
          ["streaming", "item_started"],
          ["rewound", "item_completed", rewoundTurn],
          ["internal", "item_completed", internalTurn],
          ["new-input-1", "item_completed"],
          ["new-input-2", "item_completed"],
        ] as const;

        for (const [index, [item, kind, eventTurn = turn]] of events.entries()) {
          yield* sql`INSERT INTO thread_events (thread_id, seq, event_id, origin, turn_id, kind, item_id, payload, occurred_at)
            VALUES (${thread}, ${index + 1}, ${crypto.randomUUID()}, 'worker', ${eventTurn}, ${kind}, ${item},
              ${JSON.stringify({ native: secret })}, ${index < 5 ? at : later})`;
        }
      }),
    );

    const anonymous = createClient(ui.GatewayService, createGrpcTransport({ baseUrl: gateway.grpcUrl }));
    const fields = ["messageText"];
    await expect(anonymous.getPluginActivity({ scope: "gateway", fields })).rejects.toMatchObject({
      code: Code.Unauthenticated,
    });
    const read = gateway.api.getPluginActivity;
    await expect(read({ scope: "current", threadId: `${thread}~ABCDEF0123456789`, fields })).rejects.toMatchObject({
      code: Code.InvalidArgument,
    });
    await expect(read({ scope: "gateway", fields: ["content"] })).rejects.toMatchObject({
      code: Code.InvalidArgument,
    });
    await expect(read({ scope: "gateway", fields: ["tools", "tools"] })).rejects.toMatchObject({
      code: Code.InvalidArgument,
    });
    expect((await read({ scope: "current", threadId: foreignThread, fields })).actors).toEqual([]);
    expect((await read({ scope: "project", projectId: foreignProject, fields })).actors).toEqual([]);
    const actorIds = [thread, side, `${thread}:native`, `${thread}:finished-native`].sort();
    expect((await read({ scope: "gateway" })).actors.map((actor) => actor.id).sort()).toEqual(
      [...actorIds, bot].sort(),
    );
    expect((await read({ scope: "project", projectId: project })).actors.map((actor) => actor.id).sort()).toEqual(
      actorIds,
    );
    expect((await read({ scope: "current", botId: bot })).actors).toMatchObject([
      { id: bot, kind: "bot", name: "Local bot", state: "idle" },
    ]);

    const summary = await read({ scope: "current", threadId: side });
    expect(summary.actors.map((actor) => actor.id).sort()).toEqual(actorIds);
    expect(summary.actors.every((actor) => !actor.tools.length && !actor.messages.length && !actor.usage)).toBe(true);

    const activity = await read({ scope: "current", threadId: side, fields: ["tools", "usage", "messages"] });
    const actors = new Map(activity.actors.map((actor) => [actor.id, actor]));
    expect(activity.truncated).toBe(false);
    expect(
      activity.actors
        .slice(0, 2)
        .map((actor) => actor.state)
        .sort(),
    ).toEqual(["answer", "working"]);
    expect(actors.get(thread)).toMatchObject({
      kind: "agent",
      state: "completed",
      tools: [{ id: "command", name: "command_execution", status: "completed", startedAt: at, finishedAt: later }],
      messages: [
        { id: "new-input-2", role: "user", createdAt: later },
        { id: "new-input-1", role: "user", createdAt: later },
      ],
      usage: { inputTokens: 9007199254740993n, outputTokens: 6n, cachedInputTokens: 2n },
    });
    expect(actors.get(side)).toMatchObject({ kind: "subagent", parentId: thread, state: "answer" });
    expect(actors.get(`${thread}:native`)).toMatchObject({
      kind: "subagent",
      parentId: thread,
      name: "review",
      state: "working",
      tools: [{ id: "native-tool", name: "Read", status: "running", startedAt: at, finishedAt: "" }],
      messages: [{ id: "native-reply", role: "agent", createdAt: at }],
    });
    expect(actors.get(`${thread}:native`)?.usage).toBeUndefined();
    expect(actors.get(`${thread}:finished-native`)).toMatchObject({ state: "completed" });
    const metadata = toJsonString(ui.GetPluginActivityResponseSchema, activity);
    expect(metadata).not.toContain(secret);
    expect(metadata).not.toContain(nativeReply);
    expect(metadata).not.toContain(sideReply);
    expect(metadata).not.toContain('"text"');
    expect(metadata).not.toContain('"textTruncated"');

    for (const request of [
      { scope: "current", threadId: side, fields },
      { scope: "project", projectId: project, fields: ["messages", ...fields] },
      { scope: "gateway", fields },
    ]) {
      const withText = await read(request);
      expect(withText.actors.find(({ id }) => id === thread)?.messages).toMatchObject([
        { id: "reply", role: "agent", createdAt: later, text: reply, textTruncated: true },
      ]);
      expect(withText.actors.find(({ id }) => id === `${thread}:native`)?.messages).toMatchObject([
        { id: "native-reply", role: "agent", createdAt: at, text: nativeReply, textTruncated: false },
      ]);
      expect(withText.actors.find(({ id }) => id === side)?.messages).toMatchObject([
        { id: "side-reply", role: "agent", createdAt: later, text: sideReply, textTruncated: false },
      ]);
      expect(toJsonString(ui.GetPluginActivityResponseSchema, withText)).not.toContain(secret);
    }

    await gateway.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`UPDATE threads SET memory_audience = 'conversation:shared' WHERE id = ${side}`,
      ),
    );
    const shared = await read({ scope: "current", threadId: side, fields });
    expect(shared.actors.find(({ id }) => id === side)?.messages).toEqual([]);

    await gateway.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`UPDATE threads SET memory_audience = '', remote_parent_kind = 'thread',
        remote_parent_ref = ${`${crypto.randomUUID()}~abcdef0123456789`} WHERE id = ${side}`,
      ),
    );
    const linked = await read({ scope: "current", threadId: side, fields });
    expect(linked.actors.find(({ id }) => id === side)?.messages).toEqual([]);
  } finally {
    await gateway.close();
  }
});

test("open provider subagents compete for the same actor limit as threads", async () => {
  const file = join(tempDir("canopy-plugin-activity-limit-"), "gateway.sqlite");
  const gateway = await startSqliteTestGateway(file, randomBytes(32));
  const owner = gateway.userId;
  const project = crypto.randomUUID();
  const thread = crypto.randomUUID();
  const nativeIds = Array.from({ length: 18 }, (_, index) => `task-${String(index).padStart(2, "0")}`);
  const newer = Array.from({ length: 18 }, () => crypto.randomUUID());

  try {
    await gateway.runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO projects (id, owner_user_id, name, slug)
          VALUES (${project}, ${owner}, 'Project', 'project')`;
        yield* sql`INSERT INTO threads (id, root_thread_id, project_id, owner_user_id, kind, runtime, provider, status, updated_at, last_seq)
          VALUES (${thread}, ${thread}, ${project}, ${owner}, 'main', 'gateway', 'anthropic', 'idle',
            '2026-07-14T12:00:00.001000Z', ${nativeIds.length})`;
        yield* sql`INSERT INTO threads (id, root_thread_id, project_id, owner_user_id, kind, runtime, provider, status, updated_at)
          SELECT value, value, ${project}, ${owner}, 'main', 'gateway', 'anthropic', 'idle', '2026-07-14T12:00:00.002000Z'
          FROM json_each(${JSON.stringify(newer)})`;
        yield* sql`INSERT INTO thread_items (thread_id, item_id, type, status, content, first_seq, last_seq)
          SELECT ${thread}, value, 'subagent', 'in_progress', '{"subagent":{}}', key + 1, key + 1
          FROM json_each(${JSON.stringify(nativeIds)})`;
        const events = nativeIds.map((id) => ({ id, eventId: crypto.randomUUID() }));
        yield* sql`INSERT INTO thread_events (thread_id, seq, event_id, origin, kind, item_id, payload, occurred_at, recorded_at)
          SELECT ${thread}, key + 1, value ->> 'eventId', 'worker', 'item_started', value ->> 'id', '{}',
            '2026-07-14T12:00:00.001000Z', '2026-07-14T12:00:00.001000Z'
          FROM json_each(${JSON.stringify(events)})`;
      }),
    );

    const snapshot = await gateway.api.getPluginActivity({ scope: "project", projectId: project });
    expect(snapshot.truncated).toBe(true);
    expect(snapshot.actors.map(({ id }) => id)).toEqual(nativeIds.slice(0, 16).map((id) => `${thread}:${id}`));
    expect(snapshot.actors.every(({ state }) => state === "working")).toBe(true);
  } finally {
    await gateway.close();
  }
});
