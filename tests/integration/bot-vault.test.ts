import { describe, expect, spyOn, test } from "bun:test";
import { toJsonString, type MessageInitShape } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import type { JsonObject } from "@canopy/domain";
import { Code, ConnectError } from "@connectrpc/connect";
import { Schema } from "effect";
import type { ModelInput } from "../../apps/gateway/src/bots/types.ts";
import { botsSuite, reply, tool } from "./support/bots.ts";

const origin = "https://hotel.example";
const login = { origin, operation: "login", fields: ["username", "password"], purpose: "Check my reservation" };

const payment = {
  checkout_url: origin + "/checkout",
  merchant: "Example Hotel",
  amount: "420.00",
  currency: "PLN",
  method: "Card",
  purpose: "Pay for one night",
  terms: "Free cancellation until arrival",
};

const credentials = { username: Bun.randomUUIDv7(), password: Bun.randomUUIDv7() };
const address = { full_name: Bun.randomUUIDv7(), city: Bun.randomUUIDv7(), email: Bun.randomUUIDv7() + "@example.org" };
const analytics = { site_id: crypto.randomUUID() + ".example", api_key: crypto.randomUUID() };
const canaries = [...Object.values(credentials), ...Object.values(address), ...Object.values(analytics)];
const leaked = (text: string) => canaries.some((value) => text.includes(value));
const decode = Schema.decodeSync(Schema.fromJsonString(Schema.JsonObject));

function exposedToModel(input: ModelInput) {
  return leaked(
    JSON.stringify([input.instructions, input.memoryContext, input.turn?.input, input.messages, input.tools]),
  );
}

// Check the wire response before any matcher can print the payload or an RPC error.
async function checked(call: Promise<bots.PersonalVault>) {
  const vault = await call.catch((cause) => {
    const error = ConnectError.from(cause);
    expect(leaked(error.message)).toBe(false);
    throw new ConnectError("Vault request failed", error.code);
  });

  expect(leaked(toJsonString(bots.PersonalVaultSchema, vault))).toBe(false);

  return vault;
}

// Await the RPC before entering a synchronous Bun matcher, including on rejected requests.
async function refusal(call: Promise<bots.PersonalVault>) {
  return call.then(
    () => Code.Unknown,
    (error: Error) => ConnectError.from(error).code,
  );
}

describe("private bot vault through the gateway", () => {
  const { suite, add, read, send, settled, restart } = botsSuite({ database: "sqlite" });
  const createBot = (name: string) => add(name, { approvalPolicy: "full_access" });
  const get = (botId: string, requestId = "") => checked(suite.gw.api.getPersonalVault({ botId, requestId }));

  const update = (change: MessageInitShape<typeof bots.UpdatePersonalVaultRequestSchema>) =>
    checked(suite.gw.api.updatePersonalVault(change));

  const saveLogin = (botId: string, requestId: string, name: string, site = origin) =>
    update({ botId, requestId, action: "save_grant", name, origin: site, kind: "login", values: credentials });

  async function finished(botId: string) {
    const chat = await settled(botId);
    expect(chat.working).toBe(false);
    expect(leaked(toJsonString(bots.BotConversationSchema, chat))).toBe(false);

    return chat.messages;
  }

  async function invoke(botId: string, name: string, args: JsonObject = {}) {
    const existing = new Set((await read(botId)).messages.map((message) => message.id));
    const results: string[] = [];
    let exposed = false;
    let calls = 0;
    suite.model = async (input) => {
      exposed ||= exposedToModel(input);
      const last = input.messages.at(-1)!;

      if (last.role === "tool") {
        results.push(last.text);

        return reply("Request checked");
      }

      calls++;

      return calls === 1 ? tool(name, args) : reply("Unexpected continuation");
    };

    const turn = await send(botId, "Check my reservation at Example Hotel");
    const messages = await finished(botId);
    expect(exposed).toBe(false);
    expect(calls).toBe(1);
    expect(results.length).toBe(1);
    const cards = messages.filter((message) => message.vaultRequestId && !existing.has(message.id));

    return { turn, cards, result: decode(results[0]!) };
  }

  async function request(botId: string, args: JsonObject = login, name = "request_vault_access") {
    const { turn, cards, result } = await invoke(botId, name, args);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.kind).toBe("event");
    const requestId = cards[0]!.vaultRequestId;
    expect(result).toMatchObject({ id: requestId, status: "awaiting_owner", performed: false });
    const { request: details } = await get(botId, requestId);
    expect(details).toMatchObject({ id: requestId, botId, origin: args["origin"] ?? origin, status: "pending" });

    const events: string[] = [];
    let exposed = false;
    suite.model = async (input) => {
      exposed ||= exposedToModel(input);
      const last = input.messages.at(-1)!;
      events.push(last.text);
      const source = input.messages.some((m) => m.turnId === turn && m.source?.sender === "user");
      const canAskAgain = input.tools.some((t) => t.name === "request_payment" || t.name === "request_vault_access");

      return reply(last.source?.sender === "system" && source && !canAskAgain ? "Resumed" : "Unexpected context");
    };

    async function resumed() {
      const messages = await finished(botId);
      expect(exposed).toBe(false);
      expect(events.length).toBe(1);
      expect(events[0]).toContain(turn);
      expect(events[0]).toContain(requestId);
      expect(messages.at(-1)?.text).toBe("Resumed");

      return events[0]!;
    }

    return { requestId, details: details!, resumed };
  }

  async function list(botId: string) {
    const { result, cards } = await invoke(botId, "list_vault_grants");
    expect(cards).toHaveLength(0);

    return result;
  }

  test("a saved login can be granted only on the matching bot card and exact origin", async () => {
    const { id: botId } = await createBot("Hotel");
    const other = await createBot("Unrelated");
    const save = { action: "save", botId, kind: "login", values: credentials };
    const wrongOrigin = "https://other.hotel.example";
    const wrong = await update({ ...save, name: "Other hotel", origin: wrongOrigin });
    const wrongId = wrong.entries.find((entry) => entry.origin === wrongOrigin)!.id;
    const saved = await update({ ...save, name: "Reservation", origin });
    const entryId = saved.entries.find((entry) => entry.name === "Reservation")!.id;
    expect(await list(botId)).toEqual({ grants: [] });

    const card = await request(botId);
    const grant = { botId, action: "grant", entryId, requestId: card.requestId };
    expect(card.details).toMatchObject({ operation: "login", purpose: login.purpose });
    expect(await refusal(get(other.id, card.requestId))).toBe(Code.NotFound);
    expect(await refusal(update({ ...grant, botId: other.id }))).toBe(Code.NotFound);
    expect(await refusal(update({ ...grant, entryId: wrongId }))).toBe(Code.InvalidArgument);
    expect(await refusal(saveLogin(botId, card.requestId, "Mismatched", wrongOrigin))).toBe(Code.InvalidArgument);
    const pending = await get(botId, card.requestId);
    expect(pending.request?.status).toBe("pending");
    expect(pending.entries.some((e) => e.name === "Mismatched")).toBe(false);

    const approved = await update(grant);
    expect(approved.request?.status).toBe("granted");
    const access = approved.grants.find((g) => g.entryId === entryId)!;
    expect(access).toMatchObject({ botId, operation: "login", fields: ["password", "username"] });
    await card.resumed();
    expect(await list(other.id)).toEqual({ grants: [] });
    expect(await list(botId)).toEqual({
      grants: [{ id: access.id, origin, operation: "login", fields: access.fields }],
    });
    const again = await invoke(botId, "request_vault_access", login);
    expect(again.result).toMatchObject({ status: "granted", performed: false, grant_ids: [access.id] });
    expect(again.cards).toHaveLength(0);
    const unrelated = await request(other.id);
    expect(unrelated.requestId).not.toBe(card.requestId);
    await update({ ...grant, botId: other.id, requestId: unrelated.requestId });
    await unrelated.resumed();
    await update({ botId, action: "revoke", grantId: access.id });
    expect(await list(botId)).toEqual({ grants: [] });
    expect(await list(other.id)).toEqual({
      grants: [{ id: unrelated.requestId, origin, operation: "login", fields: ["password", "username"] }],
    });
  }, 20000);

  test("a stats read uses only this bot's live grant and never returns the saved values", async () => {
    const { id: botId } = await createBot("Stats");
    const other = await createBot("Other stats");

    const scope = {
      operation: "plausible",
      origin: "https://plausible.io",
      fields: ["site_id", "api_key"],
      purpose: "Weekly report",
    };

    const card = await request(botId, scope);
    const grantId = card.requestId;
    await update({
      botId,
      requestId: grantId,
      action: "save_grant",
      name: "Blog",
      kind: scope.operation,
      origin: scope.origin,
      values: analytics,
    });
    await card.resumed();
    const payload = { results: [{ metrics: [71, 133] }], debug: analytics };
    const transport = spyOn(globalThis, "fetch").mockResolvedValue(Response.json(payload));

    try {
      const readStats = (id: string) => invoke(id, "read_site_stats", { grant_id: grantId, period: "7d" });
      const denied = { error: expect.stringContaining("Plausible access") };
      expect((await readStats(other.id)).result).toMatchObject(denied);
      expect(transport.mock.calls.length).toBe(0);
      expect((await readStats(botId)).result).toEqual({ visitors: 71, pageviews: 133, period: "7d" });
      expect(transport.mock.calls.length).toBe(1);
      const [url, options] = transport.mock.calls[0]!;
      expect(url === "https://plausible.io/api/v2/query").toBe(true);
      expect(new Headers(options?.headers).get("authorization") === "Bearer " + analytics.api_key).toBe(true);
      expect(String(options?.body).includes(analytics.site_id)).toBe(true);
      const unrelated = await request(botId);
      let result = "";
      suite.model = async (input) => {
        const last = input.messages.at(-1)!;

        if (last.role !== "tool") return tool("read_site_stats", { grant_id: grantId, period: "7d" });
        result = last.text;

        return reply("Checked scope");
      };

      await update({ botId, requestId: unrelated.requestId, action: "decline" });
      await finished(botId);
      expect(result.includes("does not give access to that site")).toBe(true);
      await update({ botId, action: "revoke", grantId });
      expect((await readStats(botId)).result).toMatchObject(denied);
      expect(transport.mock.calls.length).toBe(1);
    } finally {
      transport.mockRestore();
    }
  }, 20_000);

  test.each(["billing", "shipping"])(
    "%s access covers only the requested fields of a saved address",
    async (kind) => {
      const { id: botId } = await createBot(kind);
      const fields = ["city"];
      const name = kind + " address";
      const saved = await update({ botId, action: "save", kind, origin, name, values: address });
      const entry = saved.entries.find((e) => e.name === name)!;
      expect(entry.fields.toSorted()).toEqual(["city", "email", "full_name"]);
      const scope = { origin, operation: kind, fields, purpose: "Check local rates" };
      const card = await request(botId, scope);
      expect(card.details.fields).toEqual(fields);
      expect(
        await refusal(
          update({
            action: "save_grant",
            botId,
            requestId: card.requestId,
            kind,
            origin,
            name: "Extra fields",
            values: address,
          }),
        ),
      ).toBe(Code.InvalidArgument);
      const approved = await update({ botId, action: "grant", entryId: entry.id, requestId: card.requestId });
      const grant = approved.grants.find((g) => g.entryId === entry.id)!;
      expect(grant.fields).toEqual(fields);
      await card.resumed();
      expect(await list(botId)).toEqual({ grants: [{ id: grant.id, origin, operation: kind, fields }] });

      const broader = await request(botId, { ...scope, fields: ["city", "email"] });
      expect(broader.details.fields.toSorted()).toEqual(["city", "email"]);
      await update({ botId, action: "delete", entryId: entry.id });
      expect(await list(botId)).toEqual({ grants: [] });
      const after = await get(botId, card.requestId);
      expect(after.request?.status).toBe("revoked");
      expect(after.entries.some((e) => e.id === entry.id)).toBe(false);
    },
    15000,
  );

  test("manual checkout records a decline or owner report once and preserves the login grant", async () => {
    const { id: botId } = await createBot("Checkout");
    const access = await request(botId);
    expect(await refusal(update({ botId, requestId: access.requestId, action: "report_paid" }))).toBe(
      Code.InvalidArgument,
    );
    const approved = await saveLogin(botId, access.requestId, "Checkout login");
    const grant = approved.grants.find((g) => g.botId === botId)!;
    const event = await access.resumed();
    expect(event).toContain("permission only");
    expect(event).toContain("No sign-in");

    const first = await request(botId, payment, "request_payment");
    const { checkout_url, ...terms } = payment;
    expect(first.details).toMatchObject({ ...terms, checkoutUrl: checkout_url, operation: "payment", fields: [] });
    expect(await refusal(update({ botId, requestId: first.requestId, action: "grant", entryId: grant.entryId }))).toBe(
      Code.InvalidArgument,
    );
    const decline = { botId, requestId: first.requestId, action: "decline" };
    expect((await update(decline)).request?.status).toBe("declined");
    expect(await first.resumed()).toContain("declined");
    expect(await list(botId)).toEqual({ grants: [{ id: grant.id, origin, operation: "login", fields: grant.fields }] });

    const second = await request(botId, payment, "request_payment");
    const report = { botId, requestId: second.requestId, action: "report_paid" };
    expect((await update(report)).request?.status).toBe("reported");
    expect(await refusal(update(report))).toBe(Code.InvalidArgument);
    const reported = await second.resumed();
    expect(reported).toContain("reports paying externally");
    expect(reported).toMatch(/not (?:been )?verified/i);
    expect((await get(botId, first.requestId)).request?.status).toBe("declined");
    expect((await get(botId, second.requestId)).request?.status).toBe("reported");
  }, 20000);

  test("a revised total in the same turn supersedes the earlier checkout", async () => {
    const { id: botId } = await createBot("Revised checkout");
    const revised = { ...payment, amount: "450.00" };
    let exposed = false;
    const resumptions: string[] = [];
    suite.model = async (input) => {
      exposed ||= exposedToModel(input);
      const last = input.messages.at(-1)!;

      if (last.source?.sender === "system") {
        resumptions.push(last.text);

        return reply("Payment reported");
      }

      if (last.role === "tool") return reply("Review the revised total");

      return {
        text: "",
        calls: [
          { id: "original", name: "request_payment", arguments: payment },
          { id: "revision", name: "request_payment", arguments: revised },
        ],
      };
    };

    await send(botId, "Show the final checkout including fees");
    const cards = (await finished(botId)).filter((m) => m.vaultRequestId);
    expect(exposed).toBe(false);
    expect(cards).toHaveLength(2);
    const original = cards[0]!.vaultRequestId;
    const current = cards[1]!.vaultRequestId;
    expect((await get(botId, original)).request).toMatchObject({ amount: payment.amount, status: "expired" });
    expect(await refusal(update({ botId, requestId: original, action: "report_paid" }))).toBe(Code.InvalidArgument);
    expect((await get(botId, current)).request).toMatchObject({ amount: revised.amount, status: "pending" });
    await update({ botId, requestId: current, action: "report_paid" });
    await finished(botId);
    expect(exposed).toBe(false);
    expect(resumptions.length).toBe(1);
    expect(resumptions[0]).toContain(current);
    expect(resumptions[0]).not.toContain(original);
  }, 15000);

  test("an intervening owner message prevents an old card from granting access or resuming", async () => {
    const { id: botId } = await createBot("Change of plan");
    const card = await request(botId);
    const cancelled = "Cancel the reservation check";
    let inputs = 0;
    let exposed = false;
    suite.model = async (input) => {
      inputs++;
      exposed ||= exposedToModel(input);

      return reply("Cancelled");
    };

    await send(botId, cancelled);
    const before = await finished(botId);
    expect((await get(botId, card.requestId)).request?.status).toBe("expired");
    const name = "Superseded login";
    expect(await refusal(saveLogin(botId, card.requestId, name))).toBe(Code.InvalidArgument);
    expect((await finished(botId)).map((m) => m.id)).toEqual(before.map((m) => m.id));
    expect(exposed).toBe(false);
    expect(inputs).toBe(1);
    expect((await get(botId)).entries.some((entry) => entry.name === name)).toBe(false);
    expect(await list(botId)).toEqual({ grants: [] });
  }, 15000);

  test("an unrelated task preserves only a matching private vault request, never a checkout", async () => {
    const { id: botId } = await createBot("Parallel requests");
    suite.model = async (input) =>
      input.messages.at(-1)?.role === "tool"
        ? reply("Review both")
        : {
            text: "",
            calls: [
              { id: "access", name: "request_vault_access", arguments: login },
              { id: "checkout", name: "request_payment", arguments: payment },
            ],
          };
    const task = "Check my reservation and show a checkout";
    const original = await send(botId, task);
    const messages = await finished(botId);
    const [access, checkout] = messages.filter((m) => m.vaultRequestId).map((m) => m.vaultRequestId);

    const review = async (text: string) => {
      let listed: JsonObject = {};
      let step = 0;
      suite.model = async (input) => {
        const last = input.messages.at(-1)!;

        if (step++ === 0) return tool("review_pending_requests");

        if (step === 2) {
          listed = decode(last.text);

          return {
            text: "",
            calls: [
              { id: "payment", name: "review_pending_requests", arguments: { id: checkout!, decision: "unrelated" } },
              { id: "access", name: "review_pending_requests", arguments: { id: access!, decision: "unrelated" } },
            ],
          };
        }

        return reply("Answered");
      };

      await send(botId, text);
      await finished(botId);
      expect(listed).toEqual({
        requests: [
          {
            kind: "vault",
            operation: "login",
            target: origin,
            id: access!,
            task,
            message_id: messages.find((m) => m.text === task)!.id,
          },
        ],
      });
    };

    await review("What is the capital of Italy?");
    await restart();
    await review("How large is Rome?");
    expect((await get(botId, checkout)).request?.status).toBe("expired");
    expect(await refusal(update({ botId, requestId: checkout!, action: "report_paid" }))).toBe(Code.InvalidArgument);
    expect((await get(botId, access)).request?.status).toBe("pending");

    const events: string[] = [];
    const scopes: string[] = [];
    let exposed = false;
    suite.model = async (input) => {
      exposed ||= exposedToModel(input);
      const last = input.messages.at(-1)!;

      if (last.role === "tool") {
        scopes.push(last.text);

        return reply("Checked");
      }

      events.push(last.text);

      return tool("list_vault_grants");
    };

    await saveLogin(botId, access!, "Parallel login");
    await finished(botId);
    expect(exposed).toBe(false);
    expect(events).toHaveLength(1);
    expect(events[0]).toContain(original);
    expect(events[0]).toContain(access!);
    expect(events[0]).not.toContain(checkout!);
    expect(decode(scopes[0]!)).toEqual({
      grants: [{ id: access!, origin, operation: "login", fields: ["password", "username"] }],
    });
  }, 20000);

  test.each(["Cancel the reservation check", "Change the hotel to another one"])(
    "a mistaken unrelated decision cannot override an explicit withdrawal or edit (%s)",
    async (text) => {
      const { id: botId } = await createBot("Veto " + text.slice(0, 6));
      const { requestId } = await request(botId);
      let result: JsonObject = {};
      let step = 0;
      suite.model = async (input) => {
        if (step++ === 0) return tool("review_pending_requests");

        if (step === 2)
          return {
            text: "",
            calls: [
              {
                id: "misclassified",
                name: "review_pending_requests",
                arguments: { id: requestId, decision: "unrelated" },
              },
            ],
          };
        result = decode(input.messages.at(-1)!.text);

        return reply("Stopped");
      };

      await send(botId, text);
      await finished(botId);
      expect(result).toMatchObject({ id: requestId, decision: "cancel" });
      expect((await get(botId, requestId)).request?.status).toBe("expired");
      expect(await refusal(saveLogin(botId, requestId, "Obsolete login"))).toBe(Code.InvalidArgument);
    },
    15000,
  );

  test("checkout requires a public HTTPS URL without credentials, query or fragment", async () => {
    const { id: botId } = await createBot("Checkout links");

    for (const checkout_url of [
      "http://hotel.example/checkout",
      "https://guest@hotel.example/checkout",
      payment.checkout_url + "?ref=reservation",
      payment.checkout_url + "#receipt",
    ]) {
      const { result, cards } = await invoke(botId, "request_payment", { ...payment, checkout_url });
      expect(result).toMatchObject({ error: expect.stringContaining("HTTPS checkout") });
      expect(cards).toHaveLength(0);
    }

    const card = await request(botId, payment, "request_payment");
    expect(card.details.checkoutUrl).toBe(payment.checkout_url);
  }, 15000);

  test("browser sign-in is bound to the approved worker, one planned start and an unchanged task at dispatch", async () => {
    const { workerId, userId } = suite.gw;
    const { id: botId } = await add("Managed sign-in", { workerId, approvalPolicy: "full_access" });
    const task = "Use the browser in my booking project on my local computer to check my reservation";
    suite.model = async (input) =>
      input.messages.at(-1)?.role === "tool" ? reply("Review access") : tool("request_vault_access", login);
    await send(botId, task);
    const requestId = (await finished(botId)).find((m) => m.vaultRequestId)!.vaultRequestId;

    const args = {
      project_id: suite.projectId,
      workspace_id: suite.workspaceId,
      worker_id: workerId,
      vault_grant_id: requestId,
      provider: "codex",
      provider_instance: "bots-test",
      model: "gpt-6.1-sol",
      required_agent_tool: "browser",
      prompt: "Check my reservation",
    };

    const errors: string[] = [];
    const events: string[] = [];
    let replayed = false;
    const denied = "This action is outside the current vault decision.";
    suite.model = async (input) => {
      const turn = input.turn;

      if (!turn?.hops) return reply("Cancelled");
      events.push(turn.input);
      const start = input.tools.find((t) => t.name === "start_thread");

      if (!start) return reply("Missing start");
      const run = suite.current.bots;

      const plan = (id: string, fields: JsonObject) =>
        run.run((s) => s.planCall(turn, id, start, { ...args, ...fields }));

      const rejected = async (call: Promise<object>) =>
        errors.push(
          await call.then(
            () => "admitted",
            (e: Error) => e.message,
          ),
        );

      await rejected(plan("wrong-worker", { worker_id: crypto.randomUUID() }));
      await rejected(plan("other-grant", { vault_grant_id: crypto.randomUUID() }));
      await rejected(plan("files", { attachment_ids: [crypto.randomUUID()] }));
      await rejected(plan("device", { required_agent_tool: "device" }));
      const first = await plan("login", {});
      replayed = (await plan("login", {})).id === first.id;
      await run.run((s) => s.checkCallOrigin(userId, turn, first));
      await rejected(plan("again", {}));
      await send(botId, "Stop the reservation check");
      await rejected(run.run((s) => s.checkCallOrigin(userId, turn, first)));

      return reply("Skipped");
    };

    await update({
      botId,
      requestId,
      action: "save_login_grant",
      name: "Managed",
      kind: "login",
      origin,
      values: credentials,
    });
    await finished(botId);
    expect(leaked(JSON.stringify(events))).toBe(false);
    expect(events).toHaveLength(1);
    expect(events[0]).toContain(task);
    expect(events[0]).toContain(workerId);
    expect(events[0]).toContain(requestId);
    expect(replayed).toBe(true);
    expect(errors).toEqual(Array(6).fill(denied));
  }, 15000);

  test("invalid vault scopes never publish a card even with full access", async () => {
    const { id: botId } = await createBot("Invalid scopes");

    for (const { args, error } of [
      { args: { ...login, origin: origin + "/account" }, error: "HTTPS site" },
      { args: { ...login, fields: ["password"] }, error: "fields required" },
      { args: { ...login, operation: "billing", fields: ["password"] }, error: "fields required" },
      { args: { ...login, operation: "shipping", fields: ["city", "city"] }, error: "fields required" },
      { args: { ...login, operation: "plausible", fields: ["site_id", "api_key"] }, error: "Plausible Analytics" },
    ]) {
      const { result, cards } = await invoke(botId, "request_vault_access", args);
      expect(result).toMatchObject({ error: expect.stringContaining(error) });
      expect(cards).toHaveLength(0);
    }

    expect((await request(botId)).details.operation).toBe("login");
  }, 15000);

  test("revoking a grant before the queued continuation is claimed prevents resumption", async () => {
    const { id: botId } = await createBot("Revoke before claim");
    const card = await request(botId);
    const before = await finished(botId);
    let attempts = 0;
    suite.model = async () => {
      attempts++;

      return reply("Unexpected continuation");
    };

    await suite.current.bots.stop();

    try {
      const approved = await saveLogin(botId, card.requestId, "Temporary login");
      const grantId = approved.grants.find((g) => g.botId === botId)!.id;
      expect((await read(botId)).working).toBe(true);
      await update({ botId, action: "revoke", grantId });
    } finally {
      suite.current.bots.start();
    }

    expect((await finished(botId)).map((m) => m.id)).toEqual(before.map((m) => m.id));
    expect(attempts).toBe(0);
    expect(await list(botId)).toEqual({ grants: [] });
  }, 15000);

  test("a grant and queued decision survive a bot runtime restart until the owner revokes access", async () => {
    const { id: botId } = await createBot("Restart");
    const card = await request(botId);
    await suite.current.bots.stop();

    try {
      const saved = await saveLogin(botId, card.requestId, "Persistent login");
      expect(saved.request?.status).toBe("granted");
      expect((await read(botId)).working).toBe(true);
    } finally {
      await restart();
    }

    await card.resumed();
    const state = await get(botId);
    const grant = state.grants.find((g) => g.botId === botId)!;
    const entry = state.entries.find((e) => e.id === grant.entryId)!;
    expect(entry).toMatchObject({ kind: "login", origin, name: "Persistent login" });
    const revoke = { botId, action: "revoke", grantId: grant.id };
    expect(await list(botId)).toEqual({
      grants: [{ id: grant.id, origin, operation: "login", fields: ["password", "username"] }],
    });
    await update(revoke);
    expect(await list(botId)).toEqual({ grants: [] });
    const revoked = await get(botId, card.requestId);
    expect(revoked.request?.status).toBe("revoked");
    expect(revoked.entries.some((e) => e.id === entry.id)).toBe(true);
    expect((await request(botId)).requestId).not.toBe(card.requestId);
  }, 20000);
});
