import { expect } from "bun:test";
import { InteractionKind, Provider, TurnOutcome, type ThreadEvent } from "@canopy/contracts";
import { objectOf, parseObject, str, type JsonObject } from "@canopy/domain/json";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { Schema } from "effect";
import { SqlClient } from "effect/sql";
import type { sendWebhook } from "../../../apps/gateway/src/external-mcp/webhooks/http.ts";
import { eventually, type ScriptedTestGateway } from "./gateway.ts";

const endpoint = (name: string) => `https://8.8.8.8/${name}`;
const uuid = Schema.String.check(Schema.isUUID());
const callerSecret = crypto.randomUUID();
const privateText = "private request details";
const utc = expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d+Z$/);

/** Only the last HTTP hop is scripted. Both MCP and the worker link use real transports. */
export function webhookReceiver() {
  const requests: Parameters<typeof sendWebhook>[0][] = [];
  const replies = new Map<string, (number | Error | "timeout")[]>();
  let offset = 0;

  const send: typeof sendWebhook = async (request) => {
    requests.push(request);
    const reply = replies.get(request.url)?.shift();

    if (reply instanceof Error) throw reply;

    if (reply === "timeout") {
      request.signal.throwIfAborted();

      return new Promise<number>((_, reject) => {
        request.signal.addEventListener("abort", () => reject(new Error("Request timed out")), { once: true });
      });
    }

    return reply ?? 204;
  };

  function payload(index: number) {
    const request = requests[index];

    if (!request) throw new Error(`Missing webhook request at index ${index}`);
    const { body, secret } = request;

    if (secret) expect(body.includes(secret)).toBe(false);
    expect(body.includes(callerSecret)).toBe(false);
    expect(body).not.toContain(privateText);
    const data = parseObject(body);
    expect(data["timestamp"]).toEqual(utc);
    expect(Schema.is(uuid)(data["id"])).toBe(true);

    return data;
  }

  return {
    requests,
    replies,
    payload,
    options: { send, now: () => Date.now() + offset, retryMs: 5, timeoutMs: 200 },
    advance(ms: number) {
      offset += ms;
    },
  };
}

type Context = {
  gateway: ScriptedTestGateway;
  client: Client;
  receiver: ReturnType<typeof webhookReceiver>;
  authorize: (run: (client: Client, revoke: () => Promise<void>) => Promise<void>) => Promise<void>;
};

export async function revokeClient(url: string, clientId: string, resource: URL, token: string) {
  const response = await fetch(url, {
    method: "POST",
    body: new URLSearchParams({ client_id: clientId, token, resource: resource.href }),
  });

  expect(response.status).toBe(200);
  await response.body?.cancel();
}

export type WebhookCheck = (context: Context) => Promise<void>;

async function tool(client: Client, name: string, args: JsonObject = {}, secret?: string) {
  const result = await client.callTool({ name, arguments: args });
  const wire = JSON.stringify(result);
  expect(wire.includes(callerSecret)).toBe(false);

  if (secret) expect(wire.includes(secret)).toBe(false);
  expect(result.isError).toBeUndefined();

  return Schema.decodeUnknownSync(Schema.JsonObject)(result.structuredContent);
}

async function rejected(client: Client, name: string, args: JsonObject, reason: string) {
  const result = await client.callTool({ name, arguments: args });
  expect(result).toMatchObject({
    isError: true,
    content: [{ type: "text", text: expect.stringContaining(reason) }],
  });
}

async function subscribe(client: Client, name: string, events: string[], options: JsonObject = {}) {
  const result = await tool(client, "create_webhook", { name, url: endpoint(name), events, ...options });
  const webhook = objectOf(result["webhook"]);
  const webhookId = Schema.decodeUnknownSync(uuid)(webhook["id"]);

  if (options["secret"] || options["authType"] === "none") expect("secret" in result).toBe(false);

  return { webhookId, webhook, secret: str(result["secret"]) };
}

async function thread({ client, gateway: { api, workerId } }: Context) {
  const projectId = (await api.createProject({ name: "Notifications" })).project?.id;

  if (!projectId) throw new Error("Missing project");
  const cwd = "/repo/notifications";
  const workspaceId = (await api.createWorkspace({ projectId, workerId, rootPath: cwd })).workspace?.id;

  if (!workspaceId) throw new Error("Missing workspace");
  const input = { projectId, workspaceId, title: "Deployment", model: "gpt-5.5" };

  const result = await tool(client, "create_thread", {
    ...input,
    provider: "PROVIDER_CODEX",
    clientRequestId: crypto.randomUUID(),
  });

  const id = Schema.decodeUnknownSync(uuid)(objectOf(result["thread"])["id"]);

  return { ...input, id, workerId, cwd, provider: "codex" };
}

async function startTurn({ api, worker }: ScriptedTestGateway, threadId: string) {
  worker.holdTurns = true;
  const { turn } = await api.sendMessage({ threadId, text: "Deploy", clientRequestId: crypto.randomUUID() });

  if (!turn) throw new Error("Missing turn");

  const running = await eventually(
    () => api.getThread({ threadId }),
    (result) => result.thread?.status === "running" && worker.started.has(turn.id),
  );

  expect(running.thread?.status).toBe("running");
  expect(worker.started.has(turn.id)).toBe(true);

  return turn.id;
}

// Check exclusions only after the transaction enqueuing the event commits and all retries have settled.
async function drain({ runtime, worker }: ScriptedTestGateway, event?: ThreadEvent) {
  if (event) {
    const ack = await eventually(
      async () => worker.acks.get(event.threadId) ?? 0n,
      (seq) => seq >= event.journalSeq,
    );

    expect(ack).toBeGreaterThanOrEqual(event.journalSeq);
  }

  const pending = await eventually(
    () =>
      runtime.runPromise(
        SqlClient.SqlClient.use(
          (sql) => sql`SELECT id FROM external_mcp_deliveries WHERE next_attempt_ms IS NOT NULL LIMIT 1`,
        ),
      ),
    (rows) => rows.length === 0,
  );

  expect(pending).toEqual([]);
}

export async function checkWebhookTools({ client, gateway, receiver, authorize }: Context) {
  const grant = (await gateway.api.getExternalMcp({})).applications[0];

  if (!grant) throw new Error("Missing grant");
  const { tools } = await client.listTools();
  expect(tools.map((tool) => tool.name)).toEqual(
    expect.arrayContaining(["create_webhook", "list_webhooks", "update_webhook", "delete_webhook", "test_webhook"]),
  );

  const events = ["turn.completed"];

  await rejected(
    client,
    "create_webhook",
    { name: "Blocked", events, url: "https://127.0.0.1/notify" },
    "public HTTPS",
  );

  const { webhookId, webhook, secret } = await subscribe(client, "generated", events, { oneShot: true });
  expect(secret.length).toBeGreaterThan(0);
  expect(JSON.stringify(webhook).includes(secret)).toBe(false);
  expect(webhook).toMatchObject({
    name: "generated",
    events,
    enabled: true,
    oneShot: true,
    authType: "hmac_sha256",
    signatureHeader: "X-Canopy-Signature",
    urlOrigin: "https://8.8.8.8",
    createdViaMcp: true,
    createdBy: grant.clientId,
    createdAt: utc,
    updatedAt: utc,
    recentDelivery: null,
  });
  receiver.replies.set(endpoint("generated"), [503]);
  expect(await tool(client, "test_webhook", { webhookId }, secret)).toMatchObject({
    statusCode: 503,
    latencyMs: expect.any(Number),
  });
  expect(receiver.requests.length).toBe(1);
  expect(receiver.requests[0]?.secret === secret).toBe(true);
  expect(receiver.requests[0]?.authType).toBe("hmac_sha256");
  expect(receiver.requests[0]?.signatureHeader).toBe("X-Canopy-Signature");
  const probe = receiver.payload(0);
  expect(probe["event"]).toBe("webhook.test");
  expect(await tool(client, "list_webhooks", {}, secret)).toMatchObject({
    webhooks: [
      {
        id: webhookId,
        enabled: true,
        recentDelivery: {
          id: probe["id"],
          event: "webhook.test",
          attemptCount: 1,
          statusCode: 503,
          latencyMs: expect.any(Number),
        },
      },
    ],
  });

  const changed = {
    enabled: false,
    filters: { providers: ["codex"] },
    events: ["turn.failed"],
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };

  const url = `${endpoint("changed")}?key=${callerSecret}`;
  expect(await tool(client, "update_webhook", { webhookId, ...changed, url }, secret)).toMatchObject({
    webhook: { id: webhookId, ...changed },
  });

  await rejected(client, "update_webhook", { webhookId, url: "https://169.254.169.254/private" }, "public HTTPS");
  await tool(client, "update_webhook", { webhookId, enabled: true, expiresAt: null }, secret);
  await tool(client, "test_webhook", { webhookId }, secret);
  expect(receiver.requests[1]?.url === url).toBe(true);
  expect(receiver.requests[1]?.secret === secret).toBe(true);
  expect(receiver.requests[1]?.body.includes(callerSecret)).toBe(false);

  const other = await subscribe(client, "bearer", events, { authType: "bearer", secret: callerSecret });

  await rejected(client, "update_webhook", { webhookId: other.webhookId, url: endpoint("other") }, "bearer token");
  await tool(client, "test_webhook", { webhookId: other.webhookId });
  expect(receiver.requests[2]?.authType).toBe("bearer");
  expect(receiver.requests[2]?.url).toBe(endpoint("bearer"));
  expect(receiver.requests[2]?.secret === callerSecret).toBe(true);
  expect(receiver.payload(2)["event"]).toBe("webhook.test");
  expect(await tool(client, "delete_webhook", { webhookId: other.webhookId })).toEqual({ ok: true });

  await authorize(async (second, revoke) => {
    expect(await tool(second, "list_webhooks")).toEqual({ webhooks: [] });
    await rejected(second, "list_webhooks", { grantId: grant.id }, "input schema");

    for (const name of ["update_webhook", "test_webhook", "delete_webhook"]) {
      const args = name === "update_webhook" ? { webhookId, enabled: false } : { webhookId };
      await rejected(second, name, args, "No webhook with that ID");
    }

    expect(receiver.requests.length).toBe(3);
    expect(await tool(client, "list_webhooks", {}, secret)).toMatchObject({
      webhooks: [{ id: webhookId, enabled: true, expiresAt: null, events: changed.events, filters: changed.filters }],
    });
    const retained = await subscribe(second, "retained", events, { authType: "none" });
    await gateway.api.manageExternalMcpAuthorization({ action: "revoke", id: grant.id });

    const rows = await gateway.runtime.runPromise(
      SqlClient.SqlClient.use((sql) => sql`SELECT id FROM external_mcp_webhooks`),
    );

    expect(rows).toEqual([{ id: retained.webhookId }]);

    receiver.replies.set(endpoint("retained"), ["timeout"]);
    const probe = Promise.allSettled([gateway.api.manageWebhooks({ action: "test", webhookId: retained.webhookId })]);

    const sending = await eventually(
      async () => receiver.requests[3]?.signal,
      (signal) => !!signal,
    );

    expect(sending?.aborted).toBe(false);
    await revoke();
    expect((await probe)[0]).toMatchObject({
      status: "rejected",
      reason: { rawMessage: "The webhook test was cancelled." },
    });
    expect(sending?.aborted).toBe(true);
    expect((await gateway.api.manageWebhooks({ action: "list" })).webhooks).toHaveLength(0);
  });
}

async function pendingRequests({ gateway, receiver }: Context, threadId: string, turnId: string) {
  const request = async (kind: InteractionKind, toolName: string, input: JsonObject) => {
    const requestId = crypto.randomUUID();
    const index = receiver.requests.length;
    gateway.worker.ask({ threadId, turnId, requestId, kind, toolName, requestJson: JSON.stringify(input) });

    const received = await eventually(
      async () => receiver.requests.length,
      (count) => count > index,
    );

    expect(received).toBe(index + 1);
    const payload = receiver.payload(index);
    expect(payload).toMatchObject({
      event: "interaction.created",
      interactionId: requestId,
      thread: { id: threadId, hasPendingRequests: true },
      turn: { id: turnId, status: "running", startedAt: utc, completedAt: null },
    });

    return { requestId, payload };
  };

  const question = await request(InteractionKind.QUESTION, "request_user_input", {
    questions: [
      { id: "region", question: "Which region?", options: [{ label: "West", extra: privateText }] },
      { id: "private", question: privateText, isSecret: true },
    ],
  });

  const permission = await request(InteractionKind.PERMISSION, "Bash", { command: privateText });

  const form = await request(InteractionKind.ELICITATION, "mcp_form", {
    message: "Choose settings",
    requestedSchema: {
      type: "object",
      properties: {
        region: { type: "string", default: privateText, oneOf: [{ title: "Central", const: privateText }] },
      },
    },
  });

  expect(form.payload["pendingInteractions"]).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: question.requestId,
        kind: "question",
        prompt: "Which region?",
        options: [{ label: "West" }],
      }),
      expect.objectContaining({
        id: permission.requestId,
        kind: "permission",
        summary: expect.stringContaining("Bash"),
        options: [{ label: "Allow" }, { label: "Decline" }],
      }),
      expect.objectContaining({
        id: form.requestId,
        kind: "elicitation",
        prompt: "Choose settings",
        options: [{ label: "Central" }],
      }),
    ]),
  );

  await gateway.api.answerInteraction({ requestId: question.requestId, cancelled: true });
  await gateway.api.answerInteraction({ requestId: permission.requestId, allow: false });
  await gateway.api.answerInteraction({ requestId: form.requestId, cancelled: true });
}

export async function checkWebhookLifecycle(context: Context) {
  const { gateway, client, receiver } = context;
  const { worker } = gateway;
  const main = await thread(context);

  const { webhookId } = await subscribe(client, "once", ["interaction.created", "turn.completed"], {
    oneShot: true,
    secret: callerSecret,
    signatureHeader: "X-Receiver-Signature",
  });

  const turnId = await startTurn(gateway, main.id);
  await pendingRequests(context, main.id, turnId);
  await drain(gateway);
  expect(await tool(client, "list_webhooks")).toMatchObject({
    webhooks: [{ id: webhookId, enabled: true, recentDelivery: { event: "interaction.created", statusCode: 204 } }],
  });

  const exact = "🌳".repeat(8192);
  await drain(gateway, worker.finish(main.id, turnId, exact));
  const completed = receiver.payload(3);
  expect(completed).toMatchObject({
    event: "turn.completed",
    thread: { ...main, status: "idle", hasPendingRequests: false },
    turn: { id: turnId, ordinal: 1, status: "completed", trigger: "user", startedAt: utc, completedAt: utc },
    pendingInteractions: [],
    finalMessage: exact,
  });
  expect(completed).not.toHaveProperty("finalMessageTruncated");
  expect(receiver.requests[3]?.signatureHeader).toBe("X-Receiver-Signature");
  expect(receiver.requests[3]?.secret === callerSecret).toBe(true);
  expect(await tool(client, "list_webhooks")).toMatchObject({
    webhooks: [
      {
        id: webhookId,
        enabled: false,
        recentDelivery: {
          id: completed["id"],
          event: "turn.completed",
          statusCode: 204,
          attemptCount: 1,
          error: null,
        },
      },
    ],
  });

  await subscribe(client, "ongoing", ["turn.completed", "turn.failed", "turn.interrupted"]);
  const second = await startTurn(gateway, main.id);
  const prefix = "A".repeat(32 * 1024 - 1);
  await drain(gateway, worker.finish(main.id, second, prefix + "🌳"));
  expect(receiver.requests.length).toBe(5);
  expect(receiver.payload(4)).toMatchObject({
    event: "turn.completed",
    turn: { id: second, ordinal: 2 },
    finalMessage: prefix,
    finalMessageTruncated: true,
  });

  for (const [status, outcome] of [
    ["failed", TurnOutcome.FAILED],
    ["interrupted", TurnOutcome.INTERRUPTED],
  ] as const) {
    const index = receiver.requests.length;
    const id = await startTurn(gateway, main.id);
    await drain(gateway, worker.emit(main.id, id, { case: "turnFinished", value: { outcome, reason: privateText } }));
    const payload = receiver.payload(index);
    expect(payload).toMatchObject({
      event: `turn.${status}`,
      thread: { id: main.id },
      turn: { id, status, completedAt: utc },
    });
    expect(payload["finalMessage"]).toBeFalsy();
  }
}

export async function checkWebhookFilters(context: Context) {
  const { client, gateway, receiver } = context;
  const { api } = gateway;
  const { id, projectId, workspaceId } = await thread(context);
  const placement = { projectId, workspaceId, provider: Provider.CODEX };
  const native = (await api.createThread({ ...placement, title: "Native" })).thread;
  const side = (await api.createThread({ ...placement, parentThreadId: id, title: "Side" })).thread;

  if (!native || !side) throw new Error("Missing native or side thread");
  const other = (await api.createProject({ name: "Other" })).project;

  if (!other) throw new Error("Missing second project");

  const events = ["thread.archived"];

  const filters = {
    projectIds: [other.id, projectId],
    threadIds: [side.id, id],
    providers: ["claude", "codex"],
    onlyMainThreads: true,
    createdByMcp: true,
  };

  const once = await subscribe(client, "once", events, { filters, oneShot: true, authType: "none" });
  await subscribe(client, "project", events, { filters: { ...filters, projectIds: [other.id] } });
  await subscribe(client, "thread", events, { filters: { ...filters, threadIds: [side.id] } });
  await subscribe(client, "provider", events, { filters: { ...filters, providers: ["claude"] } });
  await subscribe(client, "main", events, { filters: { onlyMainThreads: true } });
  await subscribe(client, "mcp", events, { filters: { createdByMcp: true } });
  await subscribe(client, "native", events, { filters: { createdByMcp: false } });
  await subscribe(client, "disabled", events, { enabled: false });
  await subscribe(client, "turn", ["turn.completed"]);
  await subscribe(client, "expired", events, { expiresAt: new Date(Date.now() + 60_000).toISOString() });
  receiver.advance(120_000);

  await tool(client, "set_thread_archived", { threadId: id, archived: true });
  await api.setThreadArchived({ threadId: native.id, archived: true });
  await drain(gateway);

  const deliveries = receiver.requests.map(({ url, authType }, index) => {
    const payload = receiver.payload(index);
    expect(payload).toMatchObject({ event: "thread.archived", thread: { status: "archived" } });

    return { url, authType, thread: objectOf(payload["thread"])["id"] };
  });

  expect(deliveries).toHaveLength(6);
  expect(deliveries).toEqual(
    expect.arrayContaining([
      { url: endpoint("main"), authType: "hmac_sha256", thread: id },
      { url: endpoint("main"), authType: "hmac_sha256", thread: native.id },
      { url: endpoint("mcp"), authType: "hmac_sha256", thread: id },
      { url: endpoint("native"), authType: "hmac_sha256", thread: native.id },
      { url: endpoint("native"), authType: "hmac_sha256", thread: side.id },
      { url: endpoint("once"), authType: "none", thread: id },
    ]),
  );
  expect(await tool(client, "list_webhooks")).toMatchObject({
    webhooks: expect.arrayContaining([expect.objectContaining({ id: once.webhookId, enabled: false })]),
  });
}

export async function checkWebhookRetries(context: Context) {
  const { gateway, client, receiver } = context;
  const { id } = await thread(context);
  const events = ["turn.completed"];
  const transient = await subscribe(client, "transient", events, { oneShot: true });
  const network = await subscribe(client, "network", events, { oneShot: true, secret: callerSecret });
  const clientError = await subscribe(client, "rejected", events, { oneShot: true });

  receiver.replies.set(endpoint("transient"), [500, 503, 202]);
  receiver.replies.set(endpoint("network"), [new Error(callerSecret), "timeout", new Error(callerSecret)]);
  receiver.replies.set(endpoint("rejected"), [429]);

  const turn = await startTurn(gateway, id);
  await drain(gateway, gateway.worker.finish(id, turn, `Deployed\nAuthorization: Bearer ${callerSecret}`));
  expect(receiver.payload(0)["finalMessage"]).toContain("Deployed");
  const bodies = (name: string) => receiver.requests.filter((r) => r.url === endpoint(name)).map((r) => r.body);
  expect(bodies("transient")).toHaveLength(3);
  expect(new Set(bodies("transient")).size).toBe(1);
  expect(bodies("network")).toHaveLength(3);
  expect(bodies("rejected")).toHaveLength(1);
  const list = await tool(client, "list_webhooks");
  expect(list["webhooks"]).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: transient.webhookId,
        enabled: false,
        recentDelivery: expect.objectContaining({ statusCode: 202, attemptCount: 3, error: null }),
      }),
      expect.objectContaining({
        id: network.webhookId,
        enabled: true,
        recentDelivery: expect.objectContaining({ statusCode: null, attemptCount: 3, error: expect.any(String) }),
      }),
      expect.objectContaining({
        id: clientError.webhookId,
        enabled: true,
        recentDelivery: expect.objectContaining({ statusCode: 429, attemptCount: 1 }),
      }),
    ]),
  );
  const next = await startTurn(gateway, id);
  await drain(gateway, gateway.worker.finish(id, next));
  expect(bodies("transient")).toHaveLength(3);
  expect(bodies("network")).toHaveLength(4);
  expect(bodies("rejected")).toHaveLength(2);
}
