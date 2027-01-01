import { describe, expect, test } from "bun:test";
import type { JsonObject } from "@canopy/domain";
import { Code, ConnectError } from "@connectrpc/connect";
import { Schema } from "effect";
import { botsSuite, reply, tool } from "./support/bots.ts";
import { receiptProvider } from "./support/receipt-provider.ts";

const decode = Schema.decodeSync(Schema.fromJsonString(Schema.JsonObject));

type Hotel = ReturnType<typeof receiptProvider>;

describe("authenticated provider receipts in private chat", () => {
  const { suite, add, send, settled } = botsSuite({ database: "sqlite" });

  async function setup(hotel: Hotel, others: string[] = []) {
    const { id: botId } = await add(hotel.name, { approvalPolicy: "safe", webAccess: false });
    const accountId = await hotel.connect(suite.gw, botId, others);
    const args = { account_id: accountId, reference: hotel.booking.reference };
    const prompt = `Check booking ${hotel.booking.reference} on “${hotel.name}”.`;
    const { checkout_url, merchant, amount, currency, reference } = hotel.payment;

    const pay = {
      checkout_url,
      merchant,
      amount,
      currency,
      purpose: `One night ${reference}`,
      method: "Card",
      terms: "One time",
      receipt_account_id: accountId,
      order_reference: reference,
    };

    const checkout = `Prepare my checkout ${checkout_url} for order ${reference} and check the receipt on “${hotel.name}”.`;

    async function call(text: string, name: string, input: JsonObject, bot = botId) {
      let exposed = false;
      const results: string[] = [];
      suite.model = async (context) => {
        const last = context.messages.at(-1)!;
        exposed ||= !hotel.clean(JSON.stringify(context.messages));

        if (last.role !== "tool") return tool(name, input);
        results.push(last.text);

        return reply("Checked");
      };

      await send(bot, text);
      const chat = await settled(bot);
      expect(chat.working).toBe(false);
      expect(chat.approvals.length).toBe(0);
      expect(exposed).toBe(false);
      expect(results.length).toBe(1);
      expect(hotel.control.unexpected).toBe(0);

      return decode(results[0]!);
    }

    async function card() {
      const result = await call(checkout, "request_payment", pay);
      expect(result["status"]).toBe("awaiting_owner");
      const requestId = Schema.decodeUnknownSync(Schema.String)(result["id"]);
      const state = await suite.gw.api.getPersonalVault({ botId, requestId });
      expect(
        state.request?.amount === amount && state.request.merchant === merchant && state.request.status === "pending",
      ).toBe(true);
      expect(hotel.calls.length).toBe(0);

      return requestId;
    }

    async function report(requestId: string) {
      const results: string[] = [];
      let scoped = false;
      suite.model = async (context) => {
        const last = context.messages.at(-1)!;

        if (last.role === "tool") {
          results.push(last.text);

          return reply("Receipt checked");
        }

        scoped =
          context.turn?.client_request_id === `vault:${requestId}` &&
          context.tools.some((t) => t.name === "verify_payment") &&
          !context.tools.some((t) => ["request_payment", "verify_booking"].includes(t.name) || t.source === "mcp");

        return tool("verify_payment", { request_id: requestId });
      };

      const update = () => suite.gw.api.updatePersonalVault({ botId, requestId, action: "report_paid" });
      expect((await update()).request?.status).toBe("reported");
      const chat = await settled(botId);
      expect(chat.working).toBe(false);
      expect(scoped).toBe(true);
      expect(results.length).toBe(1);
      expect(hotel.clean(results[0]!)).toBe(true);
      expect(
        await update().then(
          () => Code.Unknown,
          (err: Error) => ConnectError.from(err).code,
        ),
      ).toBe(Code.InvalidArgument);

      return decode(results[0]!);
    }

    return { accountId, botId, call, card, report, args, prompt, pay, checkout };
  }

  test("a manual payment report resumes exactly its own checkout and never initiates a payment", async () => {
    await using hotel = receiptProvider();
    const f = await setup(hotel);
    const id = await f.card();
    const result = await f.report(id);
    expect(result).toMatchObject({
      verified: true,
      owner_reported: true,
      status: "verified",
      provider_status: "paid",
      account_id: f.accountId,
      reference: hotel.payment.reference,
      receipt_id: hotel.payment.receipt_id,
    });
    expect(hotel.calls).toEqual([{ kind: "payment", reference: hotel.payment.reference }]);
    expect(hotel.control.unexpected).toBe(0);
    const repeated = await f.call(f.checkout, "request_payment", f.pay);
    expect(Boolean(repeated["error"])).toBe(true);
    expect(hotel.calls.length).toBe(1);
  }, 20000);

  test("a booking lookup is bound to the exact authorized account and owner reference", async () => {
    await using hotel = receiptProvider();
    const f = await setup(hotel);
    await using other = receiptProvider();
    const wrong = await other.connect(suite.gw, f.botId);
    const ask = (args: JsonObject) => f.call(f.prompt, "verify_booking", args);
    expect(Boolean((await ask({ ...f.args, account_id: wrong }))["error"])).toBe(true);
    expect(Boolean((await ask({ ...f.args, reference: f.args.reference.slice(0, -1) }))["error"])).toBe(true);
    expect(other.calls.length + hotel.calls.length).toBe(0);
    expect(await ask(f.args)).toMatchObject({
      status: "verified",
      verified: true,
      provider_status: "confirmed",
      receipt_id: hotel.booking.receipt_id,
    });
    expect(hotel.calls).toEqual([{ kind: "booking", reference: hotel.booking.reference }]);
    expect(other.calls.length).toBe(0);
  }, 20000);

  test("payment evidence must be unique and match every saved checkout field", async () => {
    await using hotel = receiptProvider();
    const f = await setup(hotel);
    const id = await f.card();
    hotel.control.records = [];
    expect(await f.report(id)).toMatchObject({ verified: false, owner_reported: true, status: "self_reported" });

    const check = async (records: JsonObject[], status: string) => {
      hotel.control.records = records;
      const before = hotel.calls.length;
      const result = await f.call(`Check the payment for ${id}.`, "verify_payment", { request_id: id });
      expect(hotel.calls.length).toBe(before + 1);
      expect(result).toMatchObject({ verified: false, owner_reported: true, status });
      expect("receipt_id" in result).toBe(false);
    };

    const paid = hotel.payment;
    const pending = { ...paid, status: "pending" };
    await check([pending], "pending");
    await check([paid, paid], "duplicate");
    await check([paid, pending], "conflicting");

    for (const mismatch of [
      { amount: "420.01" },
      { merchant: "Other Hotel" },
      { currency: "EUR" },
      { reference: paid.reference + "0" },
      { checkout_url: paid.checkout_url + "/new" },
    ])
      await check([{ ...paid, ...mismatch }], "conflicting");
  }, 35000);

  test("a stale card and a fabricated request cannot query the issuer", async () => {
    await using hotel = receiptProvider();
    const f = await setup(hotel);
    const id = await f.card();

    const verify = (bot: string, key: string) =>
      f.call(`Check payment ${key}`, "verify_payment", { request_id: key }, bot);

    expect(Boolean((await verify(f.botId, id))["error"])).toBe(true);
    const status = (await suite.gw.api.getPersonalVault({ botId: f.botId, requestId: id })).request?.status;
    expect(status).toBe("expired");

    expect(Boolean((await verify(f.botId, crypto.randomUUID()))["error"])).toBe(true);
    expect(hotel.calls.length).toBe(0);
  }, 20000);

  test("access to the same issuer does not transfer another bot's reported payment", async () => {
    await using hotel = receiptProvider();
    const { id: other } = await add("Second bot");
    const f = await setup(hotel, [other]);
    const id = await f.card();
    expect((await f.report(id))["verified"]).toBe(true);
    const result = await f.call(`Check the payment for ${id}.`, "verify_payment", { request_id: id }, other);
    expect(Boolean(result["error"])).toBe(true);
    expect(hotel.calls.length).toBe(1);
  }, 20000);

  test("an anonymous service cannot verify or be configured on a payment card", async () => {
    await using hotel = receiptProvider();
    hotel.control.anonymous = true;
    const f = await setup(hotel);
    const lookup = await f.call(f.prompt, "verify_booking", f.args);
    const card = await f.call(f.checkout, "request_payment", f.pay);
    expect(Boolean(lookup["error"] && card["error"])).toBe(true);
    expect(hotel.calls.length).toBe(0);
    expect((await settled(f.botId)).messages.some((m) => m.vaultRequestId)).toBe(false);
  }, 20000);

  test("replacing credentials while a checkout is open cannot transfer its verification", async () => {
    await using hotel = receiptProvider();
    const f = await setup(hotel);
    const id = await f.card();
    const account = (await suite.gw.api.listConnectors({ botId: f.botId })).accounts.find((a) => a.id === f.accountId)!;
    await hotel.rotate(suite.gw, f.accountId, account.revision);
    const result = await f.report(id);
    expect(Boolean(result["error"])).toBe(true);
    expect(hotel.calls.length).toBe(0);
  }, 20000);

  test("text, MCP errors, stale challenges, reflected credentials and a changed tool never verify bookings", async () => {
    await using hotel = receiptProvider();
    const f = await setup(hotel);
    const ask = () => f.call(f.prompt, "verify_booking", f.args);

    for (const flag of ["textOnly", "isError", "replay"] as const) {
      hotel.control[flag] = true;
      expect(await ask()).toMatchObject({ verified: false, status: "unavailable" });
      hotel.control[flag] = false;
    }

    hotel.control.records = [{ ...hotel.booking, reference: "Other" }];
    expect(await ask()).toMatchObject({ verified: false, status: "conflicting" });
    hotel.echo();
    expect(await ask()).toMatchObject({ verified: false, status: "unavailable" });
    expect(hotel.calls.length).toBe(5);
    hotel.control.records = [hotel.booking];
    hotel.control.unsafe = true;
    expect(await ask()).toMatchObject({ verified: false, status: "unavailable" });
    expect(hotel.calls.length).toBe(5);
  }, 30000);

  test("withdrawing bot access during the read prevents disclosure", async () => {
    await using hotel = receiptProvider();
    const f = await setup(hotel);
    const account = (await suite.gw.api.listConnectors({ botId: f.botId })).accounts.find((a) => a.id === f.accountId)!;
    let revoked = false;
    hotel.control.beforeResponse = async () => {
      await suite.gw.api.setConnectorAccess({ accountId: f.accountId, expectedRevision: account.revision, botIds: [] });
      revoked = true;
    };

    const result = await f.call(f.prompt, "verify_booking", f.args);
    expect(revoked).toBe(true);
    expect(hotel.calls.length).toBe(1);
    expect(Boolean(result["error"])).toBe(true);
    expect(JSON.stringify(result).includes(hotel.booking.receipt_id)).toBe(false);
  }, 20000);
});
