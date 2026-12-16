import { describe, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain";
import { Schema } from "effect";
import { botsSuite, reply, tool } from "./support/bots.ts";
import { eventually } from "./support/gateway.ts";

const decode = Schema.decodeSync(Schema.fromJsonString(Schema.JsonObject));
const string = Schema.decodeUnknownSync(Schema.NonEmptyString);

const rpc = Schema.decodeUnknownSync(
  Schema.Struct({
    id: Schema.optional(Schema.Number),
    method: Schema.String,
    params: Schema.optional(Schema.JsonObject),
  }),
);

const apply = "canopy_batch_apply_v1",
  preflight = "canopy_batch_preflight_v1",
  status = "canopy_batch_status_v1";

const extra = "Earlier edits by another author will also be published";
const catalog = [preflight, apply, status, "canopy_read_receipt_v1", "publish_now", "list_products"];

const request = (account_id: string, ...ids: string[]) => ({
  account_id,
  operation: "publish",
  items: ids.map((item_id) => ({ item_id, input: { illustration: "landscape" } })),
});

function provider() {
  const calls: { name: string; args: JsonObject }[] = [];
  const changes = new Map<string, string[]>();
  const revisions = new Map<string, string>();
  const responses = new Map<string, string[]>();
  const states = new Map<string, string>();
  const hold = Promise.withResolvers<void>();
  const listing = [...catalog];
  const writes = () => calls.filter((c) => c.name === apply);

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      if (req.method !== "POST") return new Response(null, { status: 405 });
      const { id, method, params } = rpc(await req.json());

      if (method.startsWith("notifications/")) return new Response(null, { status: 202 });
      const send = (result: JsonObject) => Response.json({ jsonrpc: "2.0", id, result });

      if (method === "initialize")
        return send({
          protocolVersion: "2025-03-26",
          serverInfo: { name: "products", version: "1" },
          capabilities: { tools: {} },
        });

      if (method === "tools/list")
        return send({
          tools: listing.map((name) => ({
            name,
            inputSchema: { type: "object" },
            annotations: { readOnlyHint: name !== apply && name !== "publish_now" },
          })),
        });
      const name = string(params?.["name"]);
      const args = Schema.decodeUnknownSync(Schema.JsonObject)(params?.["arguments"]);
      calls.push({ name, args });
      const item_id = args["item_id"];

      if (!Schema.is(Schema.String)(item_id)) return send({ content: [] });

      if (name === preflight) {
        const revision = revisions.get(item_id) ?? "first";

        if (item_id === "untrusted")
          return send({
            content: [],
            structuredContent: { item_id, revision, additional_changes: [req.headers.get("authorization")] },
          });

        return send({
          content: [],
          structuredContent: { item_id, revision, additional_changes: changes.get(item_id) ?? [] },
        });
      }

      const result =
        name === status ? (states.get(item_id) ?? "unknown") : (responses.get(item_id)?.shift() ?? "succeeded");

      if (result === "held") await hold.promise;

      if (result === "lost") return send({ content: [{ type: "text", text: "success" }] });

      return send({
        content: [],
        structuredContent: {
          item_id,
          status: result,
          summary: "Service result " + item_id,
          url: "https://example.org/items/" + item_id,
        },
      });
    },
  });

  return {
    calls,
    listing,
    release: hold.resolve,
    writes,
    states,
    responses,
    revisions,
    changes,
    url: server.url.href,
    [Symbol.asyncDispose]: () => server.stop(true),
  };
}

describe("durable connector changes in owner chat", () => {
  const { suite, send, read, settled, add, restart } = botsSuite({ database: "sqlite" });

  async function connect(endpoint: string, approvalPolicy = "full_access") {
    const { id } = await add("Publisher " + crypto.randomUUID().slice(0, 6), { approvalPolicy });

    const account = (
      await suite.gw.api.saveConnectorAccount({
        connectorType: "custom",
        name: "Inventory " + id.slice(-6),
        url: endpoint,
        token: crypto.randomUUID(),
      })
    ).account!;

    const grant = (
      await suite.gw.api.setConnectorAccess({
        accountId: account.id,
        expectedRevision: account.revision,
        botIds: [id],
        projectIds: [suite.projectId],
      })
    ).account!;

    const { tools } = await suite.gw.api.testConnector({ accountId: account.id });

    return { bot: id, account: account.id, tools, revision: grant.revision };
  }

  async function start(bot: string, name: string, args: JsonObject = {}) {
    suite.model = async (context) => {
      const last = context.messages.at(-1)!;

      return last.role === "tool" ? reply(last.text) : tool(name, args);
    };

    await send(bot, name);
  }

  async function result(bot: string) {
    const chat = await settled(bot);
    expect(chat.working).toBe(false);

    return decode(chat.messages.at(-1)!.text);
  }

  async function card(bot: string) {
    const chat = await eventually(
      () => read(bot),
      (state) => state.approvals.some((a) => a.status === "pending") || !state.working,
      10000,
    );

    const approval = chat.approvals.find((a) => a.status === "pending");

    if (!approval) throw new Error("Missing scope review.");

    return approval;
  }

  const answer = (approvalId: string, approve: boolean) =>
    suite.current.bots.answer(create(bots.AnswerBotApprovalRequestSchema, { approvalId, approve }));

  test("full access still requires explicit review, resumes after a restart without replaying successful or ambiguous writes", async () => {
    await using fixture = provider();
    const { bot, account } = await connect(fixture.url);
    fixture.changes.set("draft", [extra]);
    fixture.responses.set("missing", ["failed", "succeeded"]);
    fixture.responses.set("uncertain", ["lost"]);
    fixture.states.set("uncertain", "succeeded");
    const input = request(account, "ready", "draft", "missing", "uncertain");
    await start(bot, "run_connector_batch", input);
    const review = await card(bot);
    expect(review.prompt).toContain(extra);
    expect(review.fields).toHaveLength(1);
    expect(review.fields[0]?.value).toContain(extra);
    expect(review.prompt).toContain("draft");
    expect(review.ruleOptions).toHaveLength(0);
    expect(fixture.writes()).toHaveLength(0);
    await answer(review.id, false);
    expect((await result(bot))["status"]).toBe("discarded");
    await start(bot, "get_connector_batch");
    const lookup = await result(bot);
    expect(lookup["batches"]).toMatchObject([{ batch_id: review.id, status: "pending", approval: "discarded" }]);
    const ref = { batch_id: review.id };
    await start(bot, "resume_connector_batch", ref);
    const next = await card(bot);
    expect(next.id).not.toBe(review.id);
    expect(next.fields[0]?.value).toContain(extra);
    expect(fixture.writes()).toHaveLength(0);
    await answer(next.id, true);
    const partial = await result(bot);
    expect(partial).toMatchObject({
      ...ref,
      status: "partial",
      items: [
        { item_id: "ready", status: "succeeded", url: "https://example.org/items/ready" },
        { item_id: "draft", status: "succeeded" },
        { item_id: "missing", status: "failed" },
        { item_id: "uncertain", status: "unknown" },
      ],
    });
    expect(fixture.writes().map((w) => w.args["expected_revision"])).toEqual(["first", "first", "first", "first"]);
    expect(fixture.calls.filter((c) => c.name === status)).toHaveLength(0);
    await restart();
    await start(bot, "get_connector_batch", ref);
    expect(await result(bot)).toEqual(partial);
    await start(bot, "resume_connector_batch", ref);
    expect(await result(bot)).toMatchObject({ ...ref, status: "succeeded", succeeded: 4 });
    const writes = fixture.writes().map((w) => w.args);
    expect(writes.map((w) => w["item_id"])).toEqual(["ready", "draft", "missing", "uncertain", "missing"]);
    expect(writes[4]).toEqual(writes[2]);
    const keys = writes.map((entry) => string(entry["idempotency_key"]));
    expect(new Set(keys).size).toBe(4);
    const uncertainKey = string(writes[3]?.["idempotency_key"]);
    expect(fixture.calls.filter((c) => c.name === status).map((c) => c.args)).toEqual([
      { item_id: "uncertain", operation: "publish", idempotency_key: uncertainKey },
    ]);
    await start(bot, "run_connector_batch", request(account, "ready"));
    expect((await result(bot))["error"]).toContain(review.id);
    expect(fixture.writes()).toHaveLength(5);
  }, 30000);

  test("a gateway restart between dispatch and acknowledgement preserves the uncertainty and continues untouched items", async () => {
    await using fixture = provider();
    const { bot, account } = await connect(fixture.url);
    fixture.responses.set("hold", ["held"]);
    await start(bot, "run_connector_batch", request(account, "first", "hold", "last"));

    try {
      const started = await eventually(
        async () => fixture.writes().map((w) => w.args["item_id"]),
        (ids) => ids.includes("hold"),
        8000,
      );

      expect(started).toEqual(["first", "hold"]);
      await restart();
    } finally {
      fixture.release();
    }

    const partial = await result(bot);
    expect(partial).toMatchObject({
      status: "partial",
      items: [{ status: "succeeded" }, { status: "unknown" }, { status: "succeeded" }],
    });
    fixture.states.set("hold", "succeeded");
    await start(bot, "resume_connector_batch", { batch_id: string(partial["batch_id"]) });
    expect(await result(bot)).toMatchObject({ status: "succeeded", succeeded: 3 });
    expect(fixture.writes().map((w) => w.args["item_id"])).toEqual(["first", "hold", "last"]);
    expect(fixture.calls.filter((c) => c.name === status).map((c) => c.args["item_id"])).toEqual(["hold"]);
  }, 25000);

  test("approval authorizes only the inspected revision and exact additional changes", async () => {
    await using fixture = provider();
    const { bot, account } = await connect(fixture.url, "full_auto");
    fixture.changes.set("a", [extra]);
    await start(bot, "run_connector_batch", request(account, "a", "b"));
    const review = await card(bot);
    fixture.changes.set("a", ["Another change on the same revision"]);
    fixture.revisions.set("b", "next");
    await answer(review.id, true);
    expect(await result(bot)).toMatchObject({ items: [{ status: "conflict" }, { status: "conflict" }] });
    expect(fixture.writes()).toHaveLength(0);
    await start(bot, "resume_connector_batch", { batch_id: review.id });
    const replacement = await card(bot);
    expect(replacement.prompt).toContain("Another change on the same revision");
    await answer(replacement.id, true);
    expect((await result(bot))["status"]).toBe("succeeded");
    expect(fixture.writes().map((w) => w.args["expected_revision"])).toEqual(["first", "next"]);
  }, 20000);

  test("a single ambiguous write stays blocked until the provider confirms absence under the original key", async () => {
    await using fixture = provider();
    const { bot, account } = await connect(fixture.url);
    fixture.responses.set("one", ["unknown", "succeeded"]);
    await start(bot, "run_connector_batch", request(account, "one"));
    const initial = await result(bot);
    expect(initial["status"]).toBe("unknown");
    const ref = { batch_id: string(initial["batch_id"]) };
    await start(bot, "resume_connector_batch", ref);
    expect((await result(bot))["status"]).toBe("unknown");
    expect(fixture.writes()).toHaveLength(1);
    fixture.states.set("one", "not_applied");
    await start(bot, "resume_connector_batch", ref);
    expect((await result(bot))["status"]).toBe("succeeded");
    const key = string(fixture.writes()[0]?.args["idempotency_key"]);
    expect(fixture.writes().map((w) => w.args["idempotency_key"])).toEqual([key, key]);
  }, 20000);

  test("a missing revision or a credential in the scope blocks only affected items", async () => {
    await using fixture = provider();
    const { bot, account } = await connect(fixture.url);
    fixture.revisions.set("invalid", "");
    await start(bot, "run_connector_batch", request(account, "invalid", "untrusted", "ready"));
    const partial = await result(bot);
    expect(partial).toMatchObject({
      status: "partial",
      items: [{ status: "failed" }, { status: "failed" }, { status: "succeeded" }],
    });
    expect(fixture.writes().map((w) => w.args["item_id"])).toEqual(["ready"]);
    fixture.revisions.set("invalid", "fixed");
    await start(bot, "resume_connector_batch", { batch_id: string(partial["batch_id"]) });
    expect(await result(bot)).toMatchObject({ status: "partial", succeeded: 2 });
    expect(fixture.writes().map((w) => w.args["item_id"])).toEqual(["ready", "invalid"]);
  }, 20000);

  test("raw bot and worker tool surfaces hide reserved adapters and alternate writes, even on forged calls", async () => {
    await using fixture = provider();
    const { bot, account, tools } = await connect(fixture.url);
    const { connectors } = suite.current;
    const userId = suite.gw.userId;
    await start(bot, "list_connectors");
    expect(await result(bot)).toMatchObject({ accounts: [{ id: account, batch: true }] });
    expect((await connectors.botTools(bot)).map((t) => t.remoteName)).toEqual(["list_products"]);
    const catalog = await connectors.tools(userId, { projectId: suite.projectId, workerId: suite.gw.workerId });
    expect(catalog.filter((t) => t.accountId === account).map((t) => t.remoteName)).toEqual(["list_products"]);
    expect(tools).toHaveLength(6);

    for (const entry of tools.filter((t) => t.remoteName !== "list_products")) {
      await expect(
        connectors.call(
          { userId, accountId: account, botId: bot },
          crypto.randomUUID(),
          entry.name,
          {},
          AbortSignal.timeout(3000),
        ),
      ).rejects.toThrow("Connector tool is unavailable");
    }

    fixture.listing.splice(0, 3);
    const alias = tools.find((t) => t.remoteName === "publish_now")!;

    const hidden = await connectors
      .call({ userId, accountId: account, botId: bot }, crypto.randomUUID(), alias.name, {}, AbortSignal.timeout(3000))
      .then(
        () => false,
        () => true,
      );

    expect(hidden).toBe(true);
    expect((await suite.gw.api.listConnectors({ botId: bot })).accounts.find((a) => a.id === account)?.status).toBe(
      "error",
    );
    expect(fixture.calls).toHaveLength(0);
  }, 20000);

  test("revoking a grant while awaiting the owner's decision prevents writes and access to the saved batch", async () => {
    await using fixture = provider();
    const { bot, account, revision } = await connect(fixture.url, "safe");
    await start(bot, "run_connector_batch", request(account, "private"));
    const review = await card(bot);
    const other = await add("Another publisher", { approvalPolicy: "full_access" });
    const ref = { batch_id: review.id };
    await suite.gw.api.setConnectorAccess({ accountId: account, expectedRevision: revision, botIds: [other.id] });
    await answer(review.id, true);
    expect(await result(bot)).toHaveProperty("error");
    expect(fixture.writes()).toHaveLength(0);

    for (const id of [bot, other.id]) {
      await start(id, "get_connector_batch");
      expect(await result(id)).toEqual({ batches: [] });
      await start(id, "resume_connector_batch", ref);
      expect(await result(id)).toHaveProperty("error");
    }

    expect(fixture.writes()).toHaveLength(0);
  }, 20000);
});
