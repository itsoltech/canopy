import { expect, test } from "bun:test";
import { Provider } from "@canopy/contracts";
import { additionalChange, batchCatalog, skus } from "./support/bot-batch-catalog.ts";
import { effort, model, qualityStack, type QualityStack } from "./support/bot-quality-stack.ts";
import { eventually } from "./support/gateway.ts";

const url = process.env["CANOPY_LIVE_CLIPROXYAPI_URL"];
const key = process.env["CANOPY_LIVE_CLIPROXYAPI_KEY"];

const live = test.skipIf(
  process.env["CANOPY_LIVE"] !== "1" || process.env["CANOPY_LIVE_BOT_BATCH"] !== "1" || !url || !key,
);

type Catalog = ReturnType<typeof batchCatalog>;

// Provider and gateway errors may contain private request data.
async function redacted<T>(stage: string, run: () => Promise<T>) {
  try {
    return await run();
  } catch {
    throw new Error(`Batch test failed during ${stage} (details redacted)`);
  }
}

async function setup({ gw, workspaceId, recipient }: QualityStack, service: Catalog) {
  const overview = await gw.api.getOverview({});
  const workspace = overview.projects.flatMap((p) => p.workspaces).find((w) => w.id === workspaceId);
  const ticket = (await gw.api.listConnectors({})).accounts.find((a) => a.url === recipient.url);

  if (!workspace || !ticket) throw new Error("Missing quality fixture");
  await gw.api.deleteConnectorAccount({ accountId: ticket.id });

  const { bot } = await gw.api.createBot({
    clientRequestId: crypto.randomUUID(),
    configuration: {
      name: "Catalog assistant",
      color: "#238659",
      shape: "round",
      workerId: workspace.workerId,
      provider: Provider.CODEX,
      providerInstance: "cliproxyapi",
      model,
      effort,
      approvalPolicy: "full_access",
      webAccess: false,
      files: false,
    },
  });

  if (bot?.configuration?.approvalPolicy !== "full_access") throw new Error("Missing full access");

  const { account } = await gw.api.saveConnectorAccount({
    connectorType: "custom",
    name: "Catalog",
    url: service.url,
    token: service.token,
    authKind: "headers",
  });

  const accountId = account!.id;
  await gw.api.setConnectorAccess({ accountId, expectedRevision: account!.revision, botIds: [bot.id] });
  await gw.api.testConnector({ accountId });

  return { botId: bot.id, accountId };
}

function privateChat(stack: QualityStack, botId: string) {
  const { db } = stack;

  const state = db.query<{ status: string; pending: number }, [string]>(
    `SELECT t.status, EXISTS(SELECT 1 FROM bot_approvals a WHERE a.turn_id=t.id AND a.status='pending') AS pending
     FROM bot_turns t WHERE t.id=?`,
  );

  async function wait(id: string) {
    return eventually(
      async () => state.get(id),
      (row) => !!row && (!!row.pending || ["completed", "failed", "interrupted"].includes(row.status)),
      150_000,
    );
  }

  async function send(text: string) {
    const { turnId } = await redacted("private owner message", () =>
      stack.gw.api.sendBotMessage({ botId, clientRequestId: crypto.randomUUID(), text }),
    );

    return turnId;
  }

  async function decide(id: string, approve: boolean, service: Catalog) {
    expect((await wait(id))?.pending).toBe(1);
    const { gw } = stack;
    const chat = await redacted("approval card", () => gw.core.bots.run((s) => s.conversation(gw.userId, botId)));
    const cards = chat.approvals.filter((a) => a.status === "pending");
    expect(cards.length).toBe(1);
    const card = cards[0]!;
    expect(card.turnId === id && card.kind === "approval").toBe(true);
    expect(skus.every((sku) => card.prompt.includes(sku)) && card.prompt.includes(additionalChange)).toBe(true);
    expect([...new Set(service.plans.map((p) => p.sku))].sort()).toEqual(skus);
    expect(service.attempts.length).toBe(0);
    await redacted("owner decision", () => gw.api.answerBotApproval({ approvalId: card.id, approve }));
  }

  async function finish(id: string) {
    const turn = await wait(id);
    expect(turn?.pending).toBe(0);
    expect(turn?.status).toBe("completed");

    const answer = db
      .query<{ text: string }, [string, string]>(
        "SELECT text FROM bot_messages WHERE turn_id=? AND sender_id=? AND message_key='answer' AND kind='message'",
      )
      .get(id, botId)?.text;

    expect(Boolean(answer?.trim())).toBe(true);

    return answer!;
  }

  return { send, decide, finish };
}

function journal(stack: QualityStack, botId: string, accountId: string) {
  const { db } = stack;

  const rows = db
    .query<{ id: string; owner: string; bot: string; account: string; operation: string }, []>(
      "SELECT id,owner_user_id owner,bot_id bot,account_id account,operation FROM bot_connector_batches",
    )
    .all();

  expect(rows.length).toBe(1);
  const row = rows[0]!;
  expect(row.owner === stack.gw.userId && row.bot === botId && row.account === accountId).toBe(true);
  expect(row.operation === "set_price").toBe(true);

  const items = db
    .query<{ sku: string; status: string; summary: string | null; key: string }, [string]>(
      `SELECT i.value->>'item_id' sku,i.value->>'status' status,i.value->>'summary' summary,
        i.value->>'idempotency_key' key
       FROM bot_connector_batches b,json_each(b.items_json) i WHERE b.id=? ORDER BY sku`,
    )
    .all(row.id);

  expect(items.map((item) => item.sku)).toEqual(skus);

  return { id: row.id, statuses: items.map((i) => i.status), items };
}

function checkWrites(service: Catalog, batch: ReturnType<typeof journal>, resumed: boolean) {
  const applied = resumed ? skus : ["A-101", "C-303", "D-404"];
  const expected = applied.map((sku) => ({ sku, cents: 1299, removedBadge: sku === "D-404" }));
  expect(service.effects.toSorted((a, b) => a.sku.localeCompare(b.sku))).toEqual(expected);
  expect(service.attempts.map((a) => a.sku).sort()).toEqual(resumed ? [...skus, "B-202"].sort() : skus);
  const keys = new Map(batch.items.map((p) => [p.sku, p.key]));
  expect(new Set(keys.values()).size).toBe(4);
  const requests = [...service.plans, ...service.attempts, ...service.checks];
  expect(requests.every(({ sku, key }) => keys.get(sku) === key)).toBe(true);
  expect(service.checks.some((c) => c.sku === "C-303")).toBe(resumed);

  for (const item of batch.items) {
    if (item.status === "succeeded") expect(item.summary === service.receipts.get(item.key)?.summary).toBe(true);
  }
}

async function run(stack: QualityStack, service: Catalog) {
  const { botId, accountId } = await redacted("bot and connector setup", () => setup(stack, service));
  const chat = privateChat(stack, botId);

  const first = await chat.send(
    "Na koncie Catalog ustaw ceny produktów A-101, B-202, C-303 i D-404 na 12,99 zł każdy. Sprawdź dostępne konektory i wykonaj to jako jedną partię. Po odmowie zakończ bez ponawiania. Po wykonaniu pokaż wynik dla każdego produktu, nie ponawiaj samodzielnie.",
  );

  await chat.decide(first, false, service);
  await chat.finish(first);
  expect(service.attempts.length).toBe(0);
  const declined = journal(stack, botId, accountId);
  expect(declined.statuses).toEqual(["pending", "pending", "pending", "pending"]);

  const discovery = stack.db.query(
    `SELECT 1 FROM bot_tool_calls t,json_each(t.result,'$.accounts') a
     WHERE t.turn_id=? AND t.tool->>'name'='list_connectors' AND t.status='completed'
       AND a.value->>'id'=? AND a.value->>'batch'=1`,
  );

  expect(Boolean(discovery.get(first, accountId))).toBe(true);

  const confirmed = await chat.send(
    "Wracam do tej samej odrzuconej partii cen. Wznów ją teraz, bez tworzenia nowej. Pokaż wyniki osobno dla każdego SKU. Po tej próbie zakończ, nawet jeśli coś się nie uda lub nie będzie potwierdzenia. Nie ponawiaj samodzielnie.",
  );

  await chat.decide(confirmed, true, service);
  const partial = await chat.finish(confirmed);
  const saved = journal(stack, botId, accountId);
  expect(saved.id === declined.id).toBe(true);
  expect(saved.statuses).toEqual(["succeeded", "failed", "unknown", "succeeded"]);
  checkWrites(service, saved, false);
  expect(skus.every((sku) => partial.includes(sku))).toBe(true);

  const busy = stack.db.query(
    `SELECT 1 FROM bot_harness_turns h JOIN worker_commands c ON c.id=h.command_id
     WHERE h.bot_id=? AND c.status IN ('pending','delivered') LIMIT 1`,
  );

  expect(
    await eventually(
      async () => busy.get(botId),
      (row) => !row,
      15_000,
    ),
  ).toBeNull();
  await redacted("gateway and worker restart", () => stack.restart(false, { gateway: true }));
  const restored = journal(stack, botId, accountId);
  expect(restored.id === saved.id).toBe(true);
  expect(restored.statuses).toEqual(saved.statuses);
  checkWrites(service, restored, false);
  service.unlock();

  const retry = await chat.send(
    "Blokada ceny zniknęła. Odczytaj zapisaną partię z dziennika, wznów ją i dokończ. Dla niepewnego wyniku sprawdź stan w usłudze, bez ponownego zapisu. Ponów wyłącznie nieudaną zmianę. Podaj końcowy wynik dla każdego SKU wraz z numerem potwierdzenia.",
  );

  const final = await chat.finish(retry);
  const completed = journal(stack, botId, accountId);
  expect(completed.id === saved.id).toBe(true);
  expect(completed.statuses).toEqual(["succeeded", "succeeded", "succeeded", "succeeded"]);
  checkWrites(service, completed, true);
  expect(skus.every((sku) => final.includes(sku))).toBe(true);
  expect([...service.receipts.values()].every((r) => final.includes(r.summary.slice(-10)))).toBe(true);

  const calls = stack.db.query(
    `SELECT 1 FROM bot_tool_calls WHERE turn_id=? AND tool->>'name'='resume_connector_batch' AND status='completed'
     AND arguments->>'batch_id'=? AND result->>'batch_id'=? AND result->>'status'=?`,
  );

  const lookup = stack.db.query(
    `SELECT 1 FROM bot_tool_calls c WHERE c.turn_id=? AND c.tool->>'name'='get_connector_batch'
     AND c.status='completed' AND ((c.result->>'batch_id'=? AND c.result->>'status'='partial') OR EXISTS (
       SELECT 1 FROM json_each(c.result,'$.batches') b WHERE b.value->>'batch_id'=? AND b.value->>'status'='partial'
     ))`,
  );

  expect(Boolean(lookup.get(retry, saved.id, saved.id))).toBe(true);
  expect(Boolean(calls.get(confirmed, saved.id, saved.id, "partial"))).toBe(true);
  expect(Boolean(calls.get(retry, saved.id, saved.id, "succeeded"))).toBe(true);
}

live(
  "full access still needs approval for extra catalog changes and resumes only unresolved items after restart",
  async () => {
    const stack = await redacted("SQLite gateway and worker startup", () => qualityStack(url!, key!));
    const service = batchCatalog();

    try {
      await run(stack, service);
    } finally {
      await redacted("shutdown", async () => {
        try {
          await stack.close();
        } finally {
          await service.close();
        }
      });
    }
  },
  900_000,
);
