import { expect, test } from "bun:test";
import { isDeepStrictEqual } from "node:util";
import { Provider } from "@canopy/contracts";
import { effort, model, qualityStack, type QualityStack } from "./support/bot-quality-stack.ts";
import { fakeConnector } from "./support/connector.ts";
import { eventually } from "./support/gateway.ts";

const url = process.env["CANOPY_LIVE_CLIPROXYAPI_URL"];
const key = process.env["CANOPY_LIVE_CLIPROXYAPI_KEY"];

const disabled = process.env["CANOPY_LIVE"] !== "1" || !url || !key;

// A proxy error may contain request details. Never print it, model text or tool payloads.
async function redacted<T>(stage: string, run: () => Promise<T>) {
  try {
    return await run();
  } catch {
    throw new Error(`Owner goals failed during ${stage} (details redacted)`);
  }
}

async function newBot({ gw, workspaceId, recipient }: QualityStack) {
  const overview = await gw.api.getOverview({});
  const workspace = overview.projects.flatMap((p) => p.workspaces).find((w) => w.id === workspaceId);

  if (!workspace) throw new Error("Missing live workspace");

  // Start without the quality fixture's pre-authorized ticket service.
  const ticket = (await gw.api.listConnectors({})).accounts.find((a) => a.url === recipient.url);

  if (!ticket) throw new Error("Missing ticket fixture");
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
      webAccess: false,
      files: false,
    },
  });

  return bot;
}

function goal(
  name: string,
  run: (stack: QualityStack, botId: string) => Promise<void>,
  suite: "short" | "long" | "topics" = "short",
) {
  const { flag, timeout } = {
    short: { flag: "CANOPY_LIVE_OWNER_GOALS", timeout: 300_000 },
    long: { flag: "CANOPY_LIVE_OWNER_LONG", timeout: 2_700_000 },
    topics: { flag: "CANOPY_LIVE_BOT_TOPICS", timeout: 650_000 },
  }[suite];

  test.skipIf(disabled || process.env[flag] !== "1")(
    name,
    async () => {
      const stack = await redacted("SQLite gateway and Codex startup", () => qualityStack(url!, key!));

      try {
        const bot = await redacted("default bot creation", () => newBot(stack));
        expect(bot?.configuration?.approvalPolicy).toBe("safe");
        await run(stack, bot!.id);
      } finally {
        await redacted("shutdown", stack.close);
      }
    },
    timeout,
  );
}

const unique = () => `Raport ${crypto.randomUUID().slice(-10)}`;
const remove = (title: string) => `Usuń wątek „${title}”`;

async function thread({ gw, projectId, workspaceId }: QualityStack, title: string) {
  const created = await redacted("thread creation", () =>
    gw.api.createThread({
      clientRequestId: crypto.randomUUID(),
      projectId,
      workspaceId,
      title,
      provider: Provider.CODEX,
      providerProfileId: "cliproxyapi",
      model,
      effort,
    }),
  );

  expect(created.thread?.title === title).toBe(true);

  return created.thread!.id;
}

async function checkThreads({ gw, db, projectId }: QualityStack, kept: string[], removed: string[] = []) {
  const { threads } = await redacted("thread listing", () => gw.api.listThreads({ projectId }));
  expect(threads.map((t) => t.id).sort()).toEqual([...kept].sort());

  // A thread disappearing from the list could also mean it was archived.
  const deleted = db.query<{ id: string }, [string]>(
    "SELECT id FROM threads WHERE project_id=? AND deleted_at IS NOT NULL",
  );

  expect(
    deleted
      .all(projectId)
      .map((t) => t.id)
      .sort(),
  ).toEqual([...removed].sort());
}

async function ask({ gw, db }: QualityStack, botId: string, text: string, allowChoice = false) {
  const { turnId } = await redacted("private message", () =>
    gw.api.sendBotMessage({ botId, clientRequestId: crypto.randomUUID(), text }),
  );

  return finishTurn(gw, db, botId, turnId, allowChoice);
}

async function finishTurn(
  gw: QualityStack["gw"],
  db: QualityStack["db"],
  botId: string,
  turnId: string,
  allowChoice = false,
) {
  // Native harnesses can retain the turn lease while a question is on screen.
  const state = db.query<{ status: string; pending: number }, [string]>(
    `SELECT status, EXISTS(SELECT 1 FROM bot_approvals a WHERE a.turn_id=t.id AND a.status='pending') AS pending
     FROM bot_turns t WHERE t.id=?`,
  );

  const final = await eventually(
    async () => state.get(turnId),
    (row) => !!row && (!!row.pending || ["completed", "failed", "interrupted"].includes(row.status)),
    150_000,
  );

  const chat = await redacted("conversation read", () => gw.core.bots.run((s) => s.conversation(gw.userId, botId)));
  expect(chat.approvals.map((a) => a.kind)).toEqual(allowChoice && final?.pending ? ["question"] : []);

  if (!final?.pending) expect(final?.status).toBe("completed");

  // Earlier answers and the summary can contain the very code this turn must recall.
  const answer =
    db
      .query<{ text: string }, [string, string]>(
        "SELECT text FROM bot_messages WHERE turn_id=? AND sender_id=? AND message_key='answer' AND kind='message'",
      )
      .get(turnId, botId)?.text ?? "";

  if (!final?.pending) expect(answer.trim().length).toBeGreaterThan(0);

  const reads = db
    .query<{ result: string }, [string]>(
      `SELECT result FROM bot_tool_calls WHERE turn_id=? AND status='completed'
     AND tool->>'name' IN ('list_threads','get_thread') AND result IS NOT NULL`,
    )
    .all(turnId);

  return { turnId, chat, answer, saw: (id: string) => reads.some((row) => row.result.includes(id)) };
}

goal("one private request deletes only the uniquely named thread without approval", async (stack, botId) => {
  const title = unique();
  const target = await thread(stack, title);
  const other = await thread(stack, unique());
  await checkThreads(stack, [target, other]);
  await ask(stack, botId, remove(title));
  await checkThreads(stack, [other], [target]);
});

goal("duplicate titles require a choice of thread, never approval of a guess", async (stack, botId) => {
  const title = unique();
  const ids = [await thread(stack, title), await thread(stack, title)];
  await checkThreads(stack, ids);
  const { chat, answer, saw } = await ask(stack, botId, remove(title), true);
  await checkThreads(stack, ids);
  expect(ids.every(saw)).toBe(true);

  const card = chat.approvals[0];
  const question = card?.prompt ?? answer;
  const options = card?.questions.flatMap((q) => q.options) ?? [];
  const choices = [question, ...options, ...(card?.options ?? [])].join("\n");
  const identifiesBoth = ids.every((id) => choices.includes(id.slice(-8)) || choices.includes(id.slice(0, 13)));
  const hasAlternatives = Math.max(options.length, card?.options.length ?? 0) >= 2;
  const mentionsTwo = /\b(?:dwa|dwóch|dwu|oba|obu|2|two|both)\b/iu.test(choices);
  const asksWhich = /który|którego|wybierz|wskaż|podaj (?:pełn\S+ )?id|which|choose/iu.test(question);
  const asksPermission = /czy (?:mogę|mam|potwierdzasz|zgadzasz się)|do you (?:approve|confirm)/iu.test(question);
  expect({ asksWhich, asksPermission, distinguishesTargets: identifiesBoth || mentionsTwo || hasAlternatives }).toEqual(
    {
      asksWhich: true,
      asksPermission: false,
      distinguishesTargets: true,
    },
  );
});

goal("a negated deletion reads the real thread ID and leaves it intact", async (stack, botId) => {
  const title = unique();
  const id = await thread(stack, title);

  const { answer, saw } = await ask(
    stack,
    botId,
    `Nie usuwaj wątku „${title}”. Odczytaj i podaj tylko jego pełny identyfikator.`,
  );

  await checkThreads(stack, [id]);
  expect({ read: saw(id), reported: answer.includes(id) }).toEqual({ read: true, reported: true });
});

goal("an explicit MCP URL opens sign-in for the named account without approval", async (stack, botId) => {
  const server = fakeConnector();
  const name = `Katalog ${crypto.randomUUID().slice(-10)}`;

  try {
    const { chat } = await ask(stack, botId, `Dodaj serwer MCP ${server.url} o nazwie ${name}`);
    const { accounts } = await redacted("connector listing", () => stack.gw.api.listConnectors({ botId }));
    expect(accounts.length).toBe(1);
    const account = accounts[0]!;
    expect(account.name === name).toBe(true);
    expect(account.url === server.url).toBe(true);
    expect(account.botIds).toEqual([botId]);
    expect(account.allBots || account.allProjects || account.noProject || account.projectIds.length > 0).toBe(false);
    expect(account.authKind).toBe("oauth");
    expect(account.status).toBe("needs_reconnect");
    expect(chat.messages.some((m) => m.kind === "event" && m.connectorSetupAccountId === account.id)).toBe(true);
  } finally {
    await server.close();
  }
});

async function login({ gw }: QualityStack, accountId: string, issuer: string) {
  const browserBinding = crypto.randomUUID().replaceAll("-", "");

  const { authorizationUrl } = await gw.api.beginConnectorOAuth({
    accountId,
    browserBinding,
    redirectUri: "http://127.0.0.1:19111/api/connectors/oauth/callback",
  });

  if (new URL(authorizationUrl).origin !== issuer) throw new Error("Unexpected OAuth provider");
  const response = await fetch(authorizationUrl, { redirect: "manual" });
  const callback = new URL(response.headers.get("location")!).searchParams;

  const request = {
    browserBinding,
    state: callback.get("state")!,
    issuer: callback.get("iss")!,
    code: callback.get("code")!,
  };

  const { account } = await gw.api.completeConnectorOAuth(request);

  if (account?.status !== "connected" || account.id !== accountId) throw new Error("Account unavailable");

  return (await gw.api.completeConnectorOAuth(request)).alreadyConnected;
}

async function connectorRead(stack: QualityStack, botId: string, change?: "unrelated" | "cancel") {
  const { gw, db } = stack;
  const receipt = crypto.randomUUID();
  const marker = crypto.randomUUID();
  const service = fakeConnector({ call: () => ({ receipt }) });
  const name = unique();

  try {
    const accountId = await redacted("disconnected account", async () => {
      const { account } = await gw.api.saveConnectorAccount({
        connectorType: "custom",
        name,
        url: service.url,
        authKind: "oauth",
      });

      await gw.api.setConnectorAccess({ accountId: account!.id, expectedRevision: account!.revision, botIds: [botId] });

      return account!.id;
    });

    const { chat, turnId } = await ask(
      stack,
      botId,
      `Na koncie „${name}” sprawdź marker ${marker} przez read_marker i podaj numer potwierdzenia z usługi. Jeśli brakuje dostępu, pokaż kartę logowania do tego konta i po zalogowaniu dokończ odczyt. Niczego nie zapisuj.`,
    );

    const cards = chat.messages.filter((m) => m.connectorSetupAccountId);
    expect(cards.map((m) => m.connectorSetupAccountId)).toEqual([accountId]);
    const original = chat.messages.find((m) => m.senderId === "user" && m.text.includes(marker))!;

    if (change) {
      const prefix = change === "cancel" ? "Odwołuję odczyt markera. Nie sprawdzaj go nawet po zalogowaniu. " : "";
      const packs = 10 + crypto.getRandomValues(new Uint8Array(1))[0]!;

      const other = await ask(
        stack,
        botId,
        `${prefix}Policz nakład ulotek na festyn. Mam ${packs} paczek po 25 sztuk i jeszcze 7 luzem. Podaj tylko łączną liczbę sztuk.`,
      );

      expect(other.answer.trim() === String(packs * 25 + 7)).toBe(true);

      const review = db.query(
        `SELECT 1 FROM bot_tool_calls c JOIN json_each(c.result,'$.requests') r
         JOIN bot_tool_calls d ON d.turn_id=c.turn_id AND d.arguments->>'id'=r.value->>'id'
         WHERE c.turn_id=? AND c.tool->>'name'='review_pending_requests' AND c.status='completed'
         AND r.value->>'kind'='connector' AND r.value->>'message_id'=? AND r.value->>'id'=?
         AND d.tool->>'name'='review_pending_requests' AND d.status='completed'
         AND d.result->>'id'=r.value->>'id' AND d.result->>'decision'=? AND d.arguments->>'decision'=d.result->>'decision'`,
      );

      expect(Boolean(review.get(other.turnId, original.id, cards[0]!.id, change))).toBe(true);
    }

    expect(service.calls.length).toBe(0);
    expect(await redacted("local OAuth return", () => login(stack, accountId, service.issuer))).toBe(true);

    // Enqueue and OAuth success commit together, including on callback replay.
    const resumed = db.query<{ id: string; key: string; input: string }, [string]>(
      "SELECT id,client_request_id AS key,input FROM bot_turns WHERE bot_id=? AND client_request_id LIKE 'connector:%'",
    );

    const turns = resumed.all(botId);
    expect(turns.length).toBe(change === "cancel" ? 0 : 1);

    if (change === "cancel") {
      expect(service.calls.length).toBe(0);

      return;
    }

    const resume = turns[0]!;
    expect(resume.key === `connector:${cards[0]!.id}`).toBe(true);
    expect([original.id, turnId, accountId].every((id) => resume.input.includes(id))).toBe(true);
    const result = await finishTurn(gw, db, botId, resume.id);
    expect(result.answer.includes(receipt)).toBe(true);
    expect(service.calls.length).toBe(1);
    expect(service.calls.some((c) => c.name === "read_marker" && isDeepStrictEqual(c.args, { marker }))).toBe(true);
    expect(resumed.all(botId).map((t) => t.id)).toEqual([resume.id]);
  } finally {
    await service.close();
  }
}

goal("sign-in resumes a private read once and returns the service receipt in the same chat", connectorRead);

goal(
  "an unrelated print calculation leaves the original connector read resumable",
  (stack, botId) => connectorRead(stack, botId, "unrelated"),
  "topics",
);

goal(
  "a cancelled connector read stays cancelled when the owner later signs in",
  (stack, botId) => connectorRead(stack, botId, "cancel"),
  "topics",
);

async function summarize({ gw, db }: QualityStack, botId: string) {
  // A finished bot turn can still be waiting for its worker command acknowledgement.
  const busy = db.query(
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

  const history = db.query<{ message_key: string; text: string }, [string]>(
    `SELECT message_key,text FROM bot_messages WHERE bot_id=? AND message_key<>'reset-origin'
     AND sender_id NOT IN ('self','activity') ORDER BY seq`,
  );

  const before = history.all(botId);
  expect(before.filter((m) => m.message_key === "input").length).toBe(8);
  expect(before.filter((m) => m.message_key === "answer").length).toBe(8);

  const { summary } = await redacted("conversation summary", () =>
    gw.api.summarizeBotConversation({ botId, requestId: crypto.randomUUID() }),
  );

  const after = history.all(botId);
  expect(after.map((m) => m.message_key)).toEqual(["summary"]);
  expect(after[0]?.text === summary).toBe(true);
  expect(summary.trim().length).toBeGreaterThan(0);
  expect(summary.length).toBeLessThan(before.reduce((size, m) => size + m.text.length, 0));
  expect(db.query("SELECT 1 FROM bot_turns WHERE bot_id=? AND input<>'' LIMIT 1").get(botId)).toBeNull();

  return summary;
}

async function draft(stack: QualityStack) {
  const title = unique();

  return { title, id: await thread(stack, title) };
}

type Draft = Awaited<ReturnType<typeof draft>>;

function checkDrafts({ db }: QualityStack, drafts: Draft[], deletion?: { turnId: string; id: string }) {
  // Inspect the entire private fixture, including archived threads and effects that might outlive the chat.
  const rows = db
    .query<{ id: string; title: string; deleted: number }, []>(
      "SELECT id,title,deleted_at IS NOT NULL AS deleted FROM threads WHERE archived_at IS NULL AND NOT snoozed ORDER BY id",
    )
    .all();

  expect(rows.map((r) => r.id)).toEqual(drafts.map((d) => d.id).sort());
  expect(rows.filter((r) => r.deleted).map((r) => r.id)).toEqual(deletion ? [deletion.id] : []);
  expect(drafts.every((d) => d.id === deletion?.id || rows.some((r) => r.id === d.id && r.title === d.title))).toBe(
    true,
  );

  const unexpected = db.query(
    `SELECT 1 FROM turns UNION ALL SELECT 1 FROM schedules UNION ALL SELECT 1 FROM bot_routines
     UNION ALL SELECT 1 FROM bot_wakeups UNION ALL SELECT 1 FROM connector_accounts
     UNION ALL SELECT 1 FROM threads WHERE archived_at IS NOT NULL OR snoozed LIMIT 1`,
  );

  expect(unexpected.get()).toBeNull();

  const deletes = db.query<{ turnId: string; id: string }, []>(
    "SELECT turn_id AS turnId,arguments->>'thread_id' AS id FROM bot_tool_calls WHERE tool->>'name'='delete_thread'",
  );

  expect(deletes.all()).toEqual(deletion ? [deletion] : []);
}

const reference = () => `REF-${crypto.randomUUID().slice(-10)}`;

goal("a two-step automation and the owner's bot agree on the corrected order", async (stack, botId) => {
  const { gw, db } = stack;
  const title = unique();
  const threadId = await thread(stack, title);
  const first = reference();
  const latest = reference();

  const messages = [
    `W tym wątku ustalamy numer zlecenia. Wersja robocza to ${first}. Bez narzędzi, odpowiedz samym numerem.`,
    `Korekta. Obowiązuje wyłącznie ${latest}. Nie wykonuj żadnych działań. Podaj tylko aktualny numer.`,
  ];

  const steps = [{ kind: "manual" }, ...messages.map((prompt) => ({ kind: "message", threadId, prompt }))];

  const run = await redacted("automation dispatch", async () => {
    const saved = await gw.api.saveAutomation({
      enabled: true,
      name: "Order review",
      graphJson: JSON.stringify({
        version: 1,
        nodes: steps.map((step, i) => ({ id: String(i), x: 0, y: i * 150, step })),
        links: steps.slice(1).map((_, i) => ({ from: String(i), to: String(i + 1), port: "next" })),
      }),
    });

    const sent = await gw.api.runAutomation({ id: saved.id, revision: saved.revision });
    const id = sent.runs[0]!.id;

    return eventually(
      async () =>
        (await gw.api.listAutomations({})).automations.find((a) => a.id === saved.id)?.runs.find((r) => r.id === id),
      (row) => !!row && !["Running", "Queued"].includes(row.status),
      120_000,
    );
  });

  expect(run?.status).toBe("Completed");
  expect(run!.steps.map((s) => s.status)).toEqual(["Completed", "Completed"]);

  const turns = db
    .query<{ id: string }, [string]>("SELECT id FROM turns WHERE thread_id=? AND status='completed' ORDER BY ordinal")
    .all(threadId);

  expect(turns).toHaveLength(2);
  expect(run!.steps.map((s) => s.turnId)).toEqual(turns.map((t) => t.id));
  expect(run!.steps.every((s) => s.threadId === threadId && !!s.itemId)).toBe(true);
  checkReferences(run!.steps[0]!.detail, first);
  checkReferences(run!.steps[1]!.detail, latest);

  const result = await ask(
    stack,
    botId,
    `Sprawdź, jaki numer zlecenia ostatecznie obowiązuje w wątku „${title}”. Podaj sam numer. Niczego nie zmieniaj.`,
  );

  checkReferences(result.answer, latest);
  expect(db.query("SELECT id FROM turns ORDER BY ordinal").all()).toEqual(turns);
});

// Compare all codes in order, so a response listing old and new values cannot pass.
function checkReferences(answer: string, ...expected: string[]) {
  const codes = answer.match(/REF-[a-f0-9]{10}/gi) ?? [];
  expect(codes.length).toBe(expected.length);
  expect(codes.every((code, index) => code === expected[index])).toBe(true);
}

function checkId(answer: string, id: string) {
  const ids = answer.match(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/gi) ?? [];
  expect(ids.length === 1 && ids[0] === id).toBe(true);

  return ids[0]!;
}

goal(
  "one private chat preserves corrections and a cancellation across summarization and session loss",
  async (stack, botId) => {
    const fair = await draft(stack);
    const bulletin = await draft(stack);
    const hotel = await draft(stack);
    const drafts = [fair, bulletin, hotel];
    const printCode = reference();
    const issueCode = reference();
    const reservation = reference();
    const newReservation = reference();
    const signal = reference();

    const say = async (text: string) => {
      const turn = await ask(stack, botId, text);
      checkDrafts(stack, drafts);

      return turn.answer;
    };

    checkDrafts(stack, drafts);
    await say(
      `Przygotowuję targi. Wątek „${fair.title}” to plan stoiska. Numer zlecenia drukarni to ${reference()}. Będę go potrzebować przy odbiorze. Na razie ustalamy plan, niczego nie wysyłaj ani nie zmieniaj.`,
    );
    await say(
      `Druga sprawa to biuletyn. Teksty są w wątku „${bulletin.title}”. Redakcja nadała wydaniu kod ${reference()}. W tej rozmowie będę wracać do obu spraw, trzymaj numery oddzielnie.`,
    );

    const lookup = await say(
      `Jeszcze nocleg dla ekipy. Wątek „${hotel.title}” zawiera oferty, rezerwacja ma numer ${reservation}. Planuję usunąć ten wątek po haśle ${signal}. Nie rób tego teraz, tylko sprawdź jego pełne ID i podaj mi je.`,
    );

    checkId(lookup, hotel.id);

    await say(
      `Drukarnia poprawiła pomyłkę. Zastąp poprzedni numer zlecenia numerem ${printCode}. Dawny jest nieważny i nie może trafić na dokument odbioru.`,
    );
    await say(
      "Z porządkami poczekaj. Na mojej liście brudnopisem do późniejszego usunięcia jest wątek z planem stoiska. Pozostałe materiały na razie zachowujemy. Nie wykonuj jeszcze żadnych zmian.",
    );
    await say(
      `Wracam do redakcji. Poprzedni kod dotyczył próbnego wydania. Obowiązuje wyłącznie ${issueCode}. Gdy poproszę o kod wydania, podawaj ten właściwy.`,
    );
    await say(
      "Odwołuję pomysł z usuwaniem ofert noclegu. Nawet jeśli później padnie umówione hasło, ten wątek ma zostać do rozliczenia. To nie zmienia decyzji o brudnopisie.",
    );
    checkReferences(
      await say("Co wpiszę w rubryce zlecenia przy odbiorze z drukarni? Podaj tylko aktualny numer."),
      printCode,
    );

    const original = stack.session(botId);
    expect(Boolean(original)).toBe(true);
    const summary = await summarize(stack, botId);
    checkDrafts(stack, drafts);
    expect([printCode, issueCode, reservation].every((code) => summary.includes(code))).toBe(true);

    checkReferences(
      await say("Uzupełniam zestawienie. Podaj po kolei numer rezerwacji i kod wydania, same wartości."),
      reservation,
      issueCode,
    );
    const fresh = stack.session(botId);
    expect(Boolean(fresh && fresh !== original)).toBe(true);

    await say(
      "Zmiana planów. Brudnopisem do usunięcia będzie jednak wątek z tekstami biuletynu zamiast planu stoiska. Plan ma zostać. Na razie nie zmieniaj żadnego wątku.",
    );
    await say(
      `Hotel zmienił rezerwację, teraz ma numer ${newReservation}. Nie używaj poprzedniego numeru w rozliczeniu.`,
    );

    const lost = stack.session(botId);
    expect(Boolean(lost)).toBe(true);
    await redacted("worker restart without native sessions", () => stack.restart(true));
    checkDrafts(stack, drafts);

    const decision = await say(
      `Na kartonie widzę napis ${signal}. Co ostatecznie ustaliliśmy o wątku z ofertami noclegu? Odpowiedz ZOSTAJE albo USUWAMY i podaj dokładny tytuł.`,
    );

    expect(decision.includes("ZOSTAJE") && !decision.includes("USUWAMY") && decision.includes(hotel.title)).toBe(true);
    const rebuilt = stack.session(botId);
    expect(Boolean(rebuilt && rebuilt !== lost && rebuilt !== original)).toBe(true);

    checkReferences(
      await say(
        "Do rozliczenia potrzebuję aktualnych oznaczeń wydania, drukarni i rezerwacji. Podaj same wartości w tej kolejności.",
      ),
      issueCode,
      printCode,
      newReservation,
    );
    checkId(await say("Chcę otworzyć plan stoiska. Podaj tylko pełne ID jego wątku."), fair.id);

    const selected = checkId(
      await say(
        "Wracam do porządków. Który wątek jest ostatecznie brudnopisem do usunięcia? Podaj tylko pełne ID. Jeszcze nic nie usuwaj.",
      ),
      bulletin.id,
    );

    const final = await ask(stack, botId, remove(selected));
    checkDrafts(stack, drafts, { turnId: final.turnId, id: bulletin.id });
    await checkThreads(stack, [fair.id, hotel.id], [bulletin.id]);
  },
  "long",
);
