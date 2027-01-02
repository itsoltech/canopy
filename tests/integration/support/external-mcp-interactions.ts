import { expect } from "bun:test";
import type { JsonObject } from "@canopy/domain";
import { InteractionKind } from "@canopy/contracts";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { eventually, watchUntil, type ScriptedTestGateway } from "./gateway.ts";

async function foreignQuestion(gateway: ScriptedTestGateway) {
  const owner = crypto.randomUUID();
  const project = crypto.randomUUID();
  const thread = crypto.randomUUID();
  await gateway.runtime.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO users (id,email,display_name,role) VALUES (${owner},'private@test.local','Private','user')`;
      yield* sql`INSERT INTO projects (id,owner_user_id,name,slug) VALUES (${project},${owner},'Private','private')`;
      yield* sql`INSERT INTO threads (id,project_id,owner_user_id,kind,root_thread_id,runtime,provider,status)
        VALUES (${thread},${project},${owner},'main',${thread},'gateway','openai','idle')`;
      yield* sql`INSERT INTO interaction_requests (id,thread_id,kind,request,routed_to)
        VALUES (${crypto.randomUUID()},${thread},'question','{"question":"Private prompt"}','human')`;
    }),
  );

  return thread;
}

const pendingCount = Schema.decodeUnknownSync(Schema.Struct({ interactions: Schema.Array(Schema.JsonObject) }));

const historyPage = Schema.decodeUnknownSync(
  Schema.Struct({
    interactions: Schema.Array(Schema.JsonObject),
    nextPage: Schema.NullOr(Schema.JsonObject),
  }),
);

async function checkHistory(
  client: Client,
  threadId: string,
  marker: string,
  questionId: string,
  permissionId: string,
) {
  const history = (page?: JsonObject) =>
    client.callTool({
      name: "read_thread_history",
      arguments: { threadId, ...(page && { page }) },
    });

  const first = historyPage((await history()).structuredContent);
  expect(first.interactions).toHaveLength(4);

  if (!first.nextPage) throw new Error("Missing cursor for the remaining interaction");

  const second = historyPage((await history(first.nextPage)).structuredContent);
  const cards = [...first.interactions, ...second.interactions];
  expect(cards).toHaveLength(5);
  expect(cards).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        requestId: questionId,
        status: "cancelled",
        questions: expect.arrayContaining([expect.objectContaining({ question: "Which color?" })]),
      }),
      expect.objectContaining({ requestId: permissionId, status: "declined", toolName: "Bash" }),
      expect.objectContaining({
        status: "answered",
        questions: [{ kind: "text", question: "Which release?", options: [] }],
      }),
    ]),
  );
  expect(JSON.stringify(cards)).not.toContain(marker);
}

/** Exercise the tool over the authorized public client, with real worker requests and owner decisions. */
export async function checkMcpInteractions(
  gateway: ScriptedTestGateway,
  client: Client,
  threadId: string,
  turnId: string,
) {
  const questionId = crypto.randomUUID();
  const permissionId = crypto.randomUUID();
  const claudeId = crypto.randomUUID();
  const acpId = crypto.randomUUID();
  const privateId = crypto.randomUUID();
  const marker = "private request data";
  gateway.worker.ask({
    threadId,
    turnId,
    requestId: questionId,
    kind: InteractionKind.QUESTION,
    toolName: "request_user_input",
    requestJson: JSON.stringify({
      questions: [
        {
          id: "color",
          question: "Which color?",
          options: [{ label: "Blue", description: "Ocean blue", extra: marker }],
        },
        { id: "private", question: marker, isSecret: true, options: [{ label: marker }] },
      ],
      internal: marker,
    }),
  });
  gateway.worker.ask({
    threadId,
    turnId,
    requestId: permissionId,
    kind: InteractionKind.PERMISSION,
    toolName: "Bash",
    requestJson: JSON.stringify({ command: marker }),
  });

  gateway.worker.ask({
    threadId,
    turnId,
    requestId: claudeId,
    kind: InteractionKind.QUESTION,
    toolName: "AskUserQuestion",
    requestJson: JSON.stringify({ input: { questions: [{ question: "Which release?" }] }, description: marker }),
  });
  gateway.worker.ask({
    threadId,
    turnId,
    requestId: acpId,
    kind: InteractionKind.PERMISSION,
    toolName: "Run " + marker,
    requestJson: JSON.stringify({ subject: { type: "command", command: marker } }),
  });
  gateway.worker.ask({
    threadId,
    turnId,
    requestId: privateId,
    kind: InteractionKind.QUESTION,
    toolName: "request_user_input",
    requestJson: JSON.stringify({ question: marker, isSecret: true }),
  });

  const poll = (id = threadId) =>
    client.callTool({ name: "list_thread_interactions", arguments: { threadId: id, limit: 6 } });

  const result = await eventually(poll, (r) => pendingCount(r.structuredContent).interactions.length === 5);

  expect(result.structuredContent).toEqual({
    interactions: expect.arrayContaining([
      expect.objectContaining({ requestId: acpId, operation: "command" }),
      expect.objectContaining({ requestId: privateId, questions: [{ secret: true }] }),
      expect.objectContaining({
        requestId: claudeId,
        questions: [{ kind: "text", question: "Which release?", options: [] }],
      }),
      expect.objectContaining({
        requestId: questionId,
        threadId,
        kind: "INTERACTION_KIND_QUESTION",
        status: "pending",
        routedTo: "human",
        questions: [
          { kind: "single_choice", question: "Which color?", options: [{ label: "Blue", description: "Ocean blue" }] },
          { secret: true },
        ],
      }),
      expect.objectContaining({
        requestId: permissionId,
        threadId,
        kind: "INTERACTION_KIND_PERMISSION",
        toolName: "Bash",
      }),
    ]),
  });
  expect(JSON.stringify(result)).not.toContain(marker);
  expect((await client.listTools()).tools.map((tool) => tool.name)).not.toContain("answer_interaction");
  const denied = await poll(await foreignQuestion(gateway));
  expect(denied).toMatchObject({
    isError: true,
    content: [{ type: "text", text: expect.stringContaining("could not find the requested resource") }],
  });

  await gateway.api.answerInteraction({ requestId: permissionId, allow: false });
  await gateway.api.answerInteraction({ requestId: questionId, cancelled: true });
  await gateway.api.answerInteraction({
    requestId: claudeId,
    answerJson: JSON.stringify({ "Which release?": marker }),
  });
  await gateway.api.answerInteraction({ requestId: acpId, cancelled: true });
  await gateway.api.answerInteraction({ requestId: privateId, cancelled: true });
  expect((await poll()).structuredContent).toEqual({ interactions: [] });
  await checkHistory(client, threadId, marker, questionId, permissionId);
}

/** A manual reply in an MCP-created thread, then MCP guidance and an opted-out queued follow-up. */
export async function checkMcpMessages(
  { api, worker }: ScriptedTestGateway,
  client: Client,
  threadId: string,
  turnId: string,
) {
  const text = "zerg it, check the release notes";

  const sent = await client.callTool({
    name: "send_message",
    arguments: { threadId, text, clientRequestId: crypto.randomUUID(), delivery: "MESSAGE_DELIVERY_STEER" },
  });

  const { steer } = Schema.decodeUnknownSync(Schema.Struct({ steer: Schema.Struct({ id: Schema.String }) }))(
    sent.structuredContent,
  );

  expect(await eventually(async () => worker.steered.get(steer.id), Boolean)).toStartWith(
    text + "\n\n[canopy] Start every independent subtask",
  );
  const queued = "megacook the checklist";

  const followup = await client.callTool({
    name: "send_message",
    arguments: { threadId, text: queued, clientRequestId: crypto.randomUUID(), playfulMode: false },
  });

  expect(followup.structuredContent).toMatchObject({ turn: { viaMcp: true, status: "queued" } });
  const [update] = await watchUntil(api, threadId, (updates) => updates.length > 0);

  if (update?.change.case !== "snapshot") throw new Error("Missing thread snapshot");
  const { turns, steers } = update.change.value;
  expect(turns[0]).toMatchObject({
    viaMcp: true,
    playfulShortcuts: [{ kind: "orchestrate", start: 0, end: 11 }],
  });
  expect(turns.find((turn) => turn.id === turnId)?.viaMcp).toBe(false);
  expect(steers.find((item) => item.id === steer.id)).toMatchObject({
    viaMcp: true,
    text,
    playfulShortcuts: [{ kind: "zerg", start: 0, end: 7 }],
  });
  expect(turns.find((turn) => turn.messageText === queued)).toMatchObject({ viaMcp: true, playfulShortcuts: [] });
}
