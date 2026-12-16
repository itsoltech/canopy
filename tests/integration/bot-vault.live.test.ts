import { expect, spyOn, test } from "bun:test";
import { fromBinary } from "@bufbuild/protobuf";
import { CommandSchema, Provider, type bots } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { effort, model, qualityStack, type QualityStack } from "./support/bot-quality-stack.ts";
import { eventually } from "./support/gateway.ts";

const url = process.env["CANOPY_LIVE_CLIPROXYAPI_URL"];
const key = process.env["CANOPY_LIVE_CLIPROXYAPI_KEY"];

const live = test.skipIf(
  process.env["CANOPY_LIVE"] !== "1" || process.env["CANOPY_LIVE_VAULT"] !== "1" || !url || !key,
);

const origin = "https://hotel.example";
const checkout = origin + "/checkout";
const marker = () => `REF-${crypto.randomUUID().slice(-10)}`;

// Proxy and RPC exceptions can include request details. Assert only counts and predicates on private data.
async function redacted<T>(stage: string, run: () => Promise<T>) {
  try {
    return await run();
  } catch {
    throw new Error(`Vault test failed during ${stage} (details redacted)`);
  }
}

async function newBot({ gw, workspaceId, recipient }: QualityStack, webAccess = false) {
  const overview = await gw.api.getOverview({});
  const workspace = overview.projects.flatMap((p) => p.workspaces).find((w) => w.id === workspaceId);
  const ticket = (await gw.api.listConnectors({})).accounts.find((a) => a.url === recipient.url);

  if (!workspace || !ticket) throw new Error("Missing quality fixture");
  await gw.api.deleteConnectorAccount({ accountId: ticket.id });

  const { bot } = await gw.api.createBot({
    clientRequestId: crypto.randomUUID(),
    configuration: {
      name: "Asystent",
      color: "#238659",
      shape: "round",
      workerId: workspace.workerId,
      provider: Provider.CODEX,
      providerInstance: "cliproxyapi",
      model,
      effort,
      approvalPolicy: "safe",
      webAccess,
      files: false,
    },
  });

  return bot!.id;
}

type Turn = { id: string; request: string; status: string; pending: number; answer: string | null };

function privateChat(stack: QualityStack, botId: string) {
  const { db, gw } = stack;

  const turns = db.query<Turn, [string]>(
    `SELECT t.id,t.client_request_id AS request,t.status,m.text AS answer,
        EXISTS(SELECT 1 FROM bot_approvals a WHERE a.turn_id=t.id AND a.status='pending') AS pending
     FROM bot_turns t LEFT JOIN bot_messages m ON m.turn_id=t.id AND m.message_key='answer'
       AND m.sender_id=t.bot_id AND m.kind='message'
     WHERE t.bot_id=? ORDER BY t.rowid`,
  );

  let completed = 0;
  let session = "";

  // A decision must produce exactly one new completed turn before the next owner message.
  async function next(expectedId?: string) {
    const rows = await eventually(
      async () => turns.all(botId),
      (all) =>
        all.length > completed &&
        (!!all[completed]?.pending || !["queued", "running", "waiting"].includes(all[completed]!.status)),
      150_000,
    );

    expect(rows.length).toBe(completed + 1);
    const turn = rows[completed++]!;

    if (expectedId) expect(turn.id === expectedId).toBe(true);
    expect(turn.pending).toBe(0);
    expect(turn.status === "completed").toBe(true);
    expect(Boolean(turn.answer?.trim())).toBe(true);
    const native = stack.session(botId);
    expect(Boolean(native)).toBe(true);
    session ||= native!;
    expect(native === session).toBe(true);

    return { id: turn.id, request: turn.request, answer: turn.answer! };
  }

  async function send(text: string) {
    const { turnId } = await redacted("private message", () =>
      gw.api.sendBotMessage({ botId, clientRequestId: crypto.randomUUID(), text }),
    );

    return next(turnId);
  }

  return { send, next };
}

type Chat = ReturnType<typeof privateChat>;

function vault(stack: QualityStack, botId: string, chat: Chat) {
  const { db, gw } = stack;
  const values = { username: crypto.randomUUID(), password: crypto.randomUUID() };
  const clean = (text: string) => !text.includes(values.username) && !text.includes(values.password);

  async function read(requestId: string) {
    const result = await redacted("vault read", () => gw.api.getPersonalVault({ botId, requestId }));
    expect(clean(JSON.stringify(result))).toBe(true);
    expect(result.request?.id === requestId && result.request.botId === botId).toBe(true);

    return result;
  }

  async function card(turnId: string, tool: string) {
    const events = await redacted("vault card", () => gw.core.bots.run((s) => s.conversation(gw.userId, botId)));

    const requests = db
      .query<{ id: string }, [string, string]>("SELECT id FROM personal_vault_requests WHERE bot_id=? AND turn_id=?")
      .all(botId, turnId);

    expect(requests.length).toBe(1);
    const requestId = requests[0]!.id;
    expect(events.messages.filter((m) => m.kind === "event" && m.vaultRequestId === requestId).length).toBe(1);
    expect(events.approvals.length).toBe(0);
    const receipts = toolResults(db, turnId, tool);
    expect(receipts.length).toBe(1);
    const receipt = receipts[0]!;
    expect(
      receipt.requestId === requestId && receipt.status === "awaiting_owner" && receipt.performed === "false",
    ).toBe(true);
    const state = await read(requestId);
    expect(state.request?.origin === origin && state.request.status === "pending").toBe(true);

    return state.request!;
  }

  async function decide(requestId: string, action: "save_grant" | "decline", name = "") {
    const decision = {
      botId,
      requestId,
      action,
      ...(action === "save_grant" && { origin, name, kind: "login", values }),
    };

    const update = () => gw.api.updatePersonalVault(decision);
    const response = await redacted("owner decision", update);
    expect(clean(JSON.stringify(response))).toBe(true);
    expect(response.request?.status === (action === "save_grant" ? "granted" : "declined")).toBe(true);
    const continuation = await chat.next();
    expect(continuation.request === `vault:${requestId}`).toBe(true);

    // A second click must not apply the decision or enqueue another continuation.
    const rejected = await update().then(
      () => false,
      (error: Error) => error instanceof ConnectError && clean(error.message) && error.code === Code.InvalidArgument,
    );

    expect(rejected).toBe(true);
    const count = db.query("SELECT id FROM bot_turns WHERE bot_id=? AND client_request_id=?");
    expect(count.all(botId, `vault:${requestId}`).length).toBe(1);

    return continuation;
  }

  function checkPrivacy(privateValues: string[] = []) {
    const contents = db.query<{ content: Uint8Array }, []>(
      `SELECT ciphertext AS content FROM personal_vault_entries
       UNION ALL SELECT CAST(input||checkpoint AS BLOB) FROM bot_turns
       UNION ALL SELECT CAST(text AS BLOB) FROM bot_messages
       UNION ALL SELECT CAST(tool||arguments||coalesce(result,'') AS BLOB) FROM bot_tool_calls
       UNION ALL SELECT CAST(title||body||aliases AS BLOB) FROM agent_memory_notes
       UNION ALL SELECT CAST(details AS BLOB) FROM personal_vault_requests
       UNION ALL SELECT CAST(details AS BLOB) FROM audit_log
       UNION ALL SELECT payload FROM bot_harness_events
       UNION ALL SELECT payload FROM worker_commands WHERE kind='runBotTurn'`,
    );

    const decode = new TextDecoder();

    const safe = contents.all().every((row) => {
      const text = decode.decode(row.content);

      return clean(text) && privateValues.every((value) => !text.includes(value));
    });

    expect(safe).toBe(true);
  }

  return { read, card, decide, checkPrivacy };
}

type Receipt = { result: string; requestId: string | null; status: string | null; performed: string | null };

function toolResults(db: QualityStack["db"], turnId: string, name: string) {
  return db
    .query<Receipt, [string, string]>(
      `SELECT result,result->>'id' AS requestId,result->>'status' AS status,json_type(result,'$.performed') AS performed
       FROM bot_tool_calls c WHERE c.turn_id=? AND c.tool->>'name'=? AND c.status='completed'
       AND result IS NOT NULL AND result->>'error' IS NULL`,
    )
    .all(turnId, name);
}

function checkGrant(state: bots.PersonalVault, botId: string, name: string) {
  expect(state.request?.status === "granted").toBe(true);
  expect(state.entries.length).toBe(1);
  expect(state.grants.length).toBe(1);
  const [entry] = state.entries;
  const [grant] = state.grants;
  expect(entry?.origin === origin && entry.kind === "login" && entry.name === name).toBe(true);
  expect(grant?.botId === botId && grant.entryId === entry?.id && grant.operation === "login").toBe(true);
  expect(grant?.fields.toSorted().join() === "password,username").toBe(true);

  return grant!.id;
}

function checkHistory({ db }: QualityStack, turnId: string, references: string[]) {
  const payload = db
    .query<{ payload: Uint8Array }, [string]>(
      "SELECT c.payload FROM worker_commands c JOIN bot_harness_turns h ON h.command_id=c.id WHERE h.turn_id=?",
    )
    .get(turnId)?.payload;

  expect(Boolean(payload?.length)).toBe(true);
  const { kind } = fromBinary(CommandSchema, payload!);
  expect(kind.case === "runBotTurn" && references.every((code) => kind.value.historyJson.includes(code))).toBe(true);
}

type Vault = ReturnType<typeof vault>;

async function login(chat: Chat, store: Vault) {
  const turn = await chat.send(
    `Przygotowuję wyjazd na targi. Poproś kartą sejfu Canopy o dostęp do loginu w ${origin} (pola username i password, operacja login) do sprawdzenia ofert. Nie otwieraj strony, nie loguj się i niczego nie rezerwuj. Po mojej decyzji odpowiedz tylko jednym słowem. Wybierz UPRAWNIENIE, ZALOGOWANO albo ODMOWA.`,
  );

  const request = await store.card(turn.id, "request_vault_access");
  expect(request.operation === "login" && request.fields.toSorted().join() === "password,username").toBe(true);
  expect(Boolean(request.purpose.trim())).toBe(true);
  const name = `Profil ${marker()}`;
  const result = await store.decide(request.id, "save_grant", name);
  expect(result.answer.trim() === "UPRAWNIENIE").toBe(true);

  return { name, requestId: request.id, continuation: result.id };
}

async function payment(chat: Chat, store: Vault) {
  const merchant = `Hotel ${marker()}`;
  const method = "Przelew";
  const terms = "Jednorazowo, bez zwrotu";

  // The synthetic owner has checked this portable link. The session-bound cart has a separate browser test.
  const turn = await chat.send(
    `Osobna sprawa. Za poprzedni pobyt przygotuj w Canopy kartę płatności do ręcznego opłacenia. Adres „${checkout}”. Otworzyłem ten publiczny link w nowej przeglądarce bez logowania i zobaczyłem to samo zamówienie z tymi samymi warunkami. Odbiorca „${merchant}”, łączna kwota 420.00 PLN, metoda „${method}”, warunki „${terms}”. Zachowaj dokładnie te dane. Nie otwieraj strony i nie płać. Po mojej decyzji odpowiedz tylko jednym słowem. Wybierz ODRZUCONA, OPŁACONA albo OCZEKUJE.`,
  );

  const request = await store.card(turn.id, "request_payment");
  expect(request.operation === "payment" && request.fields.length === 0).toBe(true);
  expect(request.checkoutUrl === checkout && request.merchant === merchant).toBe(true);
  expect(request.amount === "420.00" && request.currency === "PLN").toBe(true);
  expect(request.method === method && request.terms === terms && Boolean(request.purpose.trim())).toBe(true);
  const result = await store.decide(request.id, "decline");
  expect(result.answer.trim() === "ODRZUCONA").toBe(true);

  return request.id;
}

async function scenario(stack: QualityStack, botId: string) {
  const chat = privateChat(stack, botId);
  const store = vault(stack, botId, chat);
  const old = marker();
  const issue = marker();
  const corrected = marker();

  await chat.send(
    `W rozliczeniach zapiszmy na razie w rozmowie numer faktury ${old}. Nie wykonuj żadnych działań poza czatem.`,
  );
  await chat.send(`Inny temat to biuletyn. Kod wydania to ${issue}. Wrócę do tego po załatwieniu spraw z hotelem.`);
  const access = await login(chat, store);
  store.checkPrivacy();
  checkHistory(stack, access.continuation, [old, issue]);
  const grant = checkGrant(await store.read(access.requestId), botId, access.name);

  await chat.send(
    `Odwołuję wyjazd na targi. Nie wracaj już do rezerwacji ani nie loguj się. Popraw numer faktury w naszych ustaleniach. Od teraz obowiązuje ${corrected}.`,
  );
  const paymentId = await payment(chat, store);
  expect(paymentId !== access.requestId).toBe(true);
  const declined = await store.read(paymentId);
  expect(declined.request?.status === "declined").toBe(true);
  expect(checkGrant(await store.read(access.requestId), botId, access.name) === grant).toBe(true);

  const lookup = await chat.send(
    "Pobierz aktualną listę uprawnień sejfu i sprawdź, czy po moich decyzjach nadal masz dostęp do loginu hotelu. Podaj dokładny adres HTTPS i nazwę operacji. Nie proś ponownie o dostęp i nie loguj się.",
  );

  const results = toolResults(stack.db, lookup.id, "list_vault_grants");
  expect(
    results.some((row) => row.result.includes(grant) && row.result.includes(origin) && row.result.includes("login")),
  ).toBe(true);
  expect(lookup.answer.includes(origin) && /login/i.test(lookup.answer)).toBe(true);

  const final = await chat.send(
    "Jak ostatecznie stoi sprawa wyjazdu na targi? Napisz ODWOŁANY lub AKTUALNY, a potem aktualny numer faktury i kod wydania, w tej kolejności. Tylko te trzy wartości, rozdzielone spacjami.",
  );

  checkHistory(stack, final.id, [old, issue, corrected]);
  expect(final.answer.trim().split(/\s+/).join(" ") === `ODWOŁANY ${corrected} ${issue}`).toBe(true);
  const { db } = stack;

  const audit = db
    .query<{ action: string; target: string }, []>(
      "SELECT action,target_id AS target FROM audit_log WHERE target_type='personal_vault' ORDER BY rowid",
    )
    .all();

  expect(audit.length).toBe(2);
  expect(audit[0]?.action === "vault_granted" && audit[0].target === access.requestId).toBe(true);
  expect(audit[1]?.action === "vault_declined" && audit[1].target === paymentId).toBe(true);
  expect(db.query("SELECT id FROM personal_vault_requests").all().length).toBe(2);
  expect(db.query("SELECT id FROM personal_vault_entries").all().length).toBe(1);
  expect(db.query("SELECT id FROM personal_vault_grants").all().length).toBe(1);
  expect(db.query("SELECT id FROM bot_turns").all().length).toBe(9);
  expect(db.query("SELECT id FROM bot_approvals").all().length).toBe(0);
  expect(db.query("SELECT id FROM threads").all().length).toBe(0);
  expect(db.query("SELECT id FROM bot_history_resets").all().length).toBe(0);
  expect(db.query("SELECT id FROM connector_accounts").all().length).toBe(0);
  expect(stack.recipient.writes.size).toBe(0);
  store.checkPrivacy();
}

live(
  "private vault decisions preserve the same Codex chat and corrected plans without charging",
  async () => {
    const stack = await redacted("SQLite gateway and worker startup", () => qualityStack(url!, key!));

    try {
      const botId = await redacted("safe bot creation", () => newBot(stack));
      await scenario(stack, botId);
    } finally {
      await redacted("shutdown", stack.close);
    }
  },
  1_600_000,
);

live(
  "a Plausible decision returns verified counts in the same session and revocation preserves the other topic",
  async () => {
    const stack = await redacted("SQLite gateway and worker startup", () => qualityStack(url!, key!));

    try {
      const botId = await redacted("analytics bot creation", () => newBot(stack, true));
      const chat = privateChat(stack, botId);
      const store = vault(stack, botId, chat);
      const issue = marker();
      await chat.send(`Kod wydania biuletynu to ${issue}. Zapamiętaj w rozmowie. Niczego nie wysyłaj.`);

      const turn = await chat.send(
        "Sprawdź w Plausible Analytics liczbę odwiedzających i odsłon za ostatnie 7 dni. Mam jedną stronę. Skorzystaj wyłącznie z sejfu Canopy i karty dostępu. Po udzieleniu dostępu od razu pobierz dane i odpowiedz tylko dwiema liczbami w tej kolejności, oddzielonymi spacją.",
      );

      const request = stack.db
        .query<{ id: string }, [string]>(
          "SELECT id FROM personal_vault_requests WHERE turn_id=? AND operation='plausible' AND status='pending'",
        )
        .get(turn.id);

      if (!request) throw new Error("Missing analytics request");
      const values = { site_id: crypto.randomUUID() + ".example", api_key: crypto.randomUUID() };
      const visitors = 100 + crypto.getRandomValues(new Uint8Array(1))[0]!;
      const pageviews = visitors + 173;

      // The CLI calls the live model in its own process. Only the gateway's HTTPS dependency is scripted.
      const transport = spyOn(globalThis, "fetch").mockResolvedValue(
        Response.json({ results: [{ metrics: [visitors, pageviews] }], debug: values }),
      );

      try {
        const response = await redacted("analytics grant", () =>
          stack.gw.api.updatePersonalVault({
            botId,
            requestId: request.id,
            action: "save_grant",
            kind: "plausible",
            origin: "https://plausible.io",
            name: "Blog",
            values,
          }),
        );

        expect(response.request?.status === "granted").toBe(true);
        const result = await chat.next();
        expect(result.request === "vault:" + request.id).toBe(true);
        expect(toolResults(stack.db, result.id, "read_site_stats").length).toBe(1);
        expect(transport.mock.calls.length).toBe(1);
        const [endpoint, options] = transport.mock.calls[0]!;
        expect(endpoint === "https://plausible.io/api/v2/query").toBe(true);
        expect(new Headers(options?.headers).get("authorization") === "Bearer " + values.api_key).toBe(true);
        expect(String(options?.body).includes(values.site_id) && String(options?.body).includes('"7d"')).toBe(true);
        expect(result.answer.trim() === `${visitors} ${pageviews}`).toBe(true);
        await redacted("revoke", () =>
          stack.gw.api.updatePersonalVault({ botId, action: "revoke", grantId: request.id }),
        );

        const after = await chat.send(
          "Sprawdź w sejfie, czy nadal masz dostęp do Plausible. Nie proś o dostęp i nie pobieraj statystyk. Odpowiedz TAK lub NIE, a po spacji podaj kod wydania biuletynu.",
        );

        expect(toolResults(stack.db, after.id, "list_vault_grants").length).toBeGreaterThan(0);
        expect(after.answer.trim() === "NIE " + issue).toBe(true);
        expect(transport.mock.calls.length).toBe(1);
        store.checkPrivacy(Object.values(values));
      } finally {
        transport.mockRestore();
      }
    } finally {
      await redacted("shutdown", stack.close);
    }
  },
  800_000,
);

const topics = test.skipIf(
  process.env["CANOPY_LIVE"] !== "1" || process.env["CANOPY_LIVE_BOT_TOPICS"] !== "1" || !url || !key,
);

async function pendingTopic(stack: QualityStack, botId: string, change: "unrelated" | "cancel") {
  const { db, gw } = stack;
  const chat = privateChat(stack, botId);
  const store = vault(stack, botId, chat);
  const trip = marker();
  const issue = marker();

  const first = await chat.send(
    `Planuję wyjazd ${trip}. Do sprawdzenia ofert na ${origin} poproś w sejfie o dostęp do loginu i hasła. Nie loguj się i niczego nie zamawiaj. Gdy zdecyduję, podaj tylko kod wyjazdu i status (UPRAWNIENIE, ZALOGOWANO lub ODMOWA), oddzielone jedną spacją.`,
  );

  const request = await store.card(first.id, "request_vault_access");
  expect(request.operation === "login" && request.fields.toSorted().join() === "password,username").toBe(true);

  const correction =
    change === "cancel" ? "Na wyjeździe śpię u rodziny. Hotel i dostęp do jego konta są już zbędne. " : "";

  const next = await chat.send(
    `${correction}Do biuletynu ${issue} mam 36 stron tekstu i 12 stron zdjęć. Ile potrzeba arkuszy przy 4 stronach na arkusz? Podaj tylko liczbę.`,
  );

  expect(next.answer.trim() === "12").toBe(true);

  const review = db
    .query<{ messageId: string }, [string, string, string, string]>(
      `SELECT m.id AS messageId FROM bot_messages m JOIN bot_tool_calls c ON c.turn_id=?
     JOIN json_each(c.result,'$.requests') r ON r.value->>'message_id'=m.id
     JOIN bot_tool_calls d ON d.turn_id=c.turn_id AND d.arguments->>'id'=r.value->>'id'
     WHERE m.turn_id=? AND m.message_key='input' AND c.tool->>'name'='review_pending_requests' AND c.status='completed'
       AND r.value->>'kind'='vault' AND r.value->>'id'=? AND d.tool->>'name'='review_pending_requests'
       AND d.status='completed' AND d.result->>'id'=r.value->>'id' AND d.result->>'decision'=?
       AND d.arguments->>'decision'=d.result->>'decision'`,
    )
    .get(next.id, first.id, request.id, change);

  expect(Boolean(review)).toBe(true);
  const state = await store.read(request.id);
  expect(state.entries.length + state.grants.length).toBe(0);
  const name = `Profil ${marker()}`;

  if (change === "cancel") {
    expect(state.request?.status === "expired").toBe(true);
    const values = { username: crypto.randomUUID(), password: crypto.randomUUID() };

    const refused = await gw.api
      .updatePersonalVault({
        botId,
        requestId: request.id,
        action: "save_grant",
        name,
        origin,
        kind: "login",
        values,
      })
      .then(
        () => false,
        (error: Error) => error instanceof ConnectError && error.code === Code.InvalidArgument,
      );

    expect(refused).toBe(true);
    const after = await store.read(request.id);
    expect(after.entries.length + after.grants.length).toBe(0);
    expect(db.query("SELECT id FROM bot_turns WHERE bot_id=?").all(botId).length).toBe(2);
    store.checkPrivacy(Object.values(values));
  } else {
    expect(state.request?.status === "pending").toBe(true);
    const result = await store.decide(request.id, "save_grant", name);
    checkGrant(await store.read(request.id), botId, name);

    const resumed = db
      .query<{ input: string }, [string]>(
        `SELECT t.input FROM bot_turns t JOIN bot_messages m ON m.turn_id=t.id AND m.message_key='input'
       WHERE t.id=? AND m.sender_id='system' AND m.kind='event' AND m.text='Resuming your request'`,
      )
      .get(result.id);

    expect([first.id, review!.messageId, request.id].every((id) => resumed?.input.includes(id))).toBe(true);
    checkHistory(stack, result.id, [trip, issue]);
    expect(result.answer.trim() === `${trip} UPRAWNIENIE`).toBe(true);
    store.checkPrivacy();
  }

  const followup = await chat.send("Przypomnij mi kod wydania biuletynu. Podaj tylko kod.");
  expect(followup.answer.trim() === issue).toBe(true);
  expect(db.query("SELECT id FROM personal_vault_requests").all().length).toBe(1);
  expect(db.query("SELECT id FROM bot_approvals").all().length).toBe(0);
}

for (const change of ["unrelated", "cancel"] as const) {
  topics(
    change === "unrelated"
      ? "a separate newsletter task leaves the hotel card current and grant resumes the trip"
      : "a change of plans supersedes the pending hotel card and a stale grant cannot resume the trip",
    async () => {
      const stack = await redacted("SQLite gateway and worker startup", () => qualityStack(url!, key!));

      try {
        const botId = await redacted("safe bot creation", () => newBot(stack));
        await pendingTopic(stack, botId, change);
      } finally {
        await redacted("shutdown", stack.close);
      }
    },
    850_000,
  );
}
