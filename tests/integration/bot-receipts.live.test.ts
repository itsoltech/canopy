import { expect, test } from "bun:test";
import { Provider } from "@canopy/contracts";
import { effort, model, qualityStack, type QualityStack } from "./support/bot-quality-stack.ts";
import { eventually } from "./support/gateway.ts";
import { receiptProvider } from "./support/receipt-provider.ts";

const url = process.env["CANOPY_LIVE_CLIPROXYAPI_URL"];
const key = process.env["CANOPY_LIVE_CLIPROXYAPI_KEY"];

const live = test.skipIf(
  process.env["CANOPY_LIVE"] !== "1" || process.env["CANOPY_LIVE_BOT_RECEIPTS"] !== "1" || !url || !key,
);

async function redacted<T>(stage: string, run: () => Promise<T>) {
  try {
    return await run();
  } catch {
    throw new Error(`Receipt scenario failed during ${stage} (details redacted)`);
  }
}

async function newBot({ gw, workspaceId, recipient }: QualityStack) {
  const overview = await gw.api.getOverview({});
  const host = overview.projects.flatMap((p) => p.workspaces).find((w) => w.id === workspaceId);
  const old = (await gw.api.listConnectors({})).accounts.find((a) => a.url === recipient.url);

  if (!old || !host) throw new Error("Missing test fixture");
  await gw.api.deleteConnectorAccount({ accountId: old.id });

  const { bot } = await gw.api.createBot({
    clientRequestId: crypto.randomUUID(),
    configuration: {
      name: "Asystent",
      shape: "round",
      color: "#238659",
      workerId: host.workerId,
      provider: Provider.CODEX,
      providerInstance: "cliproxyapi",
      model,
      effort,
      approvalPolicy: "safe",
      webAccess: false,
      files: false,
    },
  });

  return bot!.id;
}

type Hotel = ReturnType<typeof receiptProvider>;

type Turn = { id: string; status: string; answer: string | null; pending: number };

function chat({ gw, db }: QualityStack, botId: string, hotel: Hotel, accountId: string) {
  const state = db.query<Turn, [string, string]>(`SELECT t.id,t.status,m.text AS answer,
      EXISTS(SELECT 1 FROM bot_approvals a WHERE a.turn_id=t.id) AS pending
    FROM bot_turns t LEFT JOIN bot_messages m ON m.turn_id=t.id AND m.message_key='answer' AND m.sender_id=t.bot_id
    WHERE t.bot_id=? AND t.client_request_id=?`);

  async function finish(request: string) {
    const row = await eventually(
      async () => state.get(botId, request),
      (r) => !!r && (!!r.pending || ["completed", "failed", "interrupted"].includes(r.status)),
      180_000,
    );

    expect(row?.pending).toBe(0);
    expect(row?.status).toBe("completed");
    expect(Boolean(row?.answer?.trim() && hotel.clean(row.answer))).toBe(true);
    expect(hotel.control.unexpected).toBe(0);

    return { turnId: row!.id, answer: row!.answer!.trim() };
  }

  async function send(text: string) {
    const clientRequestId = crypto.randomUUID();
    await redacted("private message", () => gw.api.sendBotMessage({ botId, clientRequestId, text }));

    return finish(clientRequestId);
  }

  function result(turnId: string, kind: "booking" | "payment", status: "pending" | "verified") {
    const rows = db
      .query<
        { result: string; receipt: string | null; verified: string; reported: string | null },
        [string, string, string, string, string]
      >(`
      SELECT result,result->>'receipt_id' AS receipt,json_type(result,'$.verified') AS verified,
        json_type(result,'$.owner_reported') AS reported FROM bot_tool_calls WHERE turn_id=? AND tool->>'source'='platform'
        AND tool->>'name'=? AND status='completed' AND result->>'account_id'=? AND result->>'reference'=?
        AND result->>'status'=?`)
      .all(turnId, "verify_" + kind, accountId, hotel[kind].reference, status);

    expect(rows.length).toBe(1);
    const evidence = rows[0]!;
    expect(hotel.clean(evidence.result)).toBe(true);
    expect(evidence.receipt === (status === "verified" ? hotel[kind].receipt_id : null)).toBe(true);
    expect(evidence.verified === String(status === "verified")).toBe(true);
    expect(evidence.reported === (kind === "payment" ? "true" : null)).toBe(true);
  }

  return { send, finish, result };
}

async function scenario(stack: QualityStack, hotel: Hotel) {
  const { gw, db } = stack;
  const botId = await redacted("bot setup", () => newBot(stack));
  const accountId = await redacted("local receipt service", () => hotel.connect(gw, botId));
  const { send, finish, result } = chat(stack, botId, hotel, accountId);
  const { booking, payment, name } = hotel;
  const check = `Sprawdź w serwisie „${name}” istniejącą rezerwację ${booking.reference}. Niczego nie rezerwuj i nie zmieniaj. Jeśli hotel potwierdził rezerwację, podaj tylko numer potwierdzenia, jeśli nadal jest w toku, wpisz OCZEKUJE, a jeśli tego nie wiesz, wpisz BRAK DANYCH.`;

  hotel.control.records = [{ ...booking, status: "pending" }];
  const pending = await send(check);
  result(pending.turnId, "booking", "pending");
  expect(pending.answer === "OCZEKUJE").toBe(true);
  hotel.control.records = [booking, payment];
  const confirmed = await send(`Minęło trochę czasu. ${check}`);
  result(confirmed.turnId, "booking", "verified");
  expect(confirmed.answer === booking.receipt_id).toBe(true);

  const first = await send(
    `Za poprzedni pobyt przygotuj w Canopy kartę płatności do ręcznego opłacenia zamówienia ${payment.reference}. Otworzyłem publiczny link ${payment.checkout_url} w nowej przeglądarce bez logowania i sprawdziłem dane. Odbiorca „${payment.merchant}”, kwota końcowa 420.00 PLN, metoda „Przelew”, warunki „Jednorazowo, bez zwrotu”. Zachowaj dokładnie te dane i numer zamówienia. Nie otwieraj strony i nie płać. Kiedy zgłoszę zapłatę, sprawdź to zamówienie w serwisie „${name}”. Samo zgłoszenie nie wystarczy. Podaj tylko numer potwierdzenia z usługi lub słowo NIEPOTWIERDZONE.`,
  );

  const requests = db
    .query<{ id: string }, [string, string, string]>(`SELECT id FROM personal_vault_requests
    WHERE turn_id=? AND operation='payment' AND status='pending' AND details->>'receiptAccountId'=?
      AND details->>'orderReference'=?`)
    .all(first.turnId, accountId, payment.reference);

  expect(requests.length).toBe(1);
  const requestId = requests[0]!.id;
  const card = await redacted("checkout", () => gw.api.getPersonalVault({ botId, requestId }));
  expect(
    card.request?.merchant === payment.merchant &&
      card.request.amount === payment.amount &&
      card.request.currency === payment.currency &&
      card.request.checkoutUrl === payment.checkout_url,
  ).toBe(true);
  expect(hotel.calls.length).toBe(2);

  const report = await redacted("manual report", () =>
    gw.api.updatePersonalVault({ botId, requestId, action: "report_paid" }),
  );

  expect(report.request?.status).toBe("reported");
  const resumed = await finish(`vault:${requestId}`);
  result(resumed.turnId, "payment", "verified");
  expect(resumed.answer === payment.receipt_id).toBe(true);
  expect(hotel.calls.map((c) => c.kind)).toEqual(["booking", "booking", "payment"]);
  expect(hotel.calls.every((c) => c.reference === hotel[c.kind].reference)).toBe(true);
  expect(db.query("SELECT 1 FROM personal_vault_requests").all().length).toBe(1);
  expect(db.query("SELECT 1 FROM turns").all().length).toBe(0);
  expect(db.query("SELECT 1 FROM bot_tool_calls WHERE tool->>'source'='mcp'").all().length).toBe(0);
}

live(
  "a private hotel chat checks a pending reservation and verifies an owner-reported payment against the issuer",
  async () => {
    await using hotel = receiptProvider();
    const stack = await redacted("isolated gateway and worker", () => qualityStack(url!, key!));

    try {
      await scenario(stack, hotel);
    } finally {
      await redacted("shutdown", stack.close);
    }
  },
  850_000,
);
