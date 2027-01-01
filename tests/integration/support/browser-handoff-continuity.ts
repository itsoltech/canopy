import { expect } from "bun:test";
import { toJsonString } from "@bufbuild/protobuf";
import { bots, ui } from "@canopy/contracts";
import { parseObject, str } from "@canopy/domain/json";
import { eventually } from "./gateway.ts";
import { code } from "./browser-handoff-shop.ts";
import type { RecoverySite, ProfileSite } from "./browser-handoff-sites.ts";
import { checkActions, checkHistory, checkPrivate, control } from "./browser-handoff-preview.ts";
import {
  checkQuestion,
  completed,
  model,
  privateBot,
  profile,
  redacted,
  type Workspace,
} from "./browser-handoff-runtime.ts";
import { checkMasked, checkVaultLogin, vaultAudit } from "./browser-handoff-vault-audit.ts";

async function permit(workspace: Workspace, site: ProfileSite | RecoverySite) {
  const { gw, workerId, projectId, session } = workspace;
  const chat = await privateBot(workspace, site);
  const { botId, send, wait } = chat;
  const audit = vaultAudit(gw, site, botId);
  const reference = code();

  const ask = async (text: string) => {
    const { turnId } = await send(text);
    const turn = await redacted("owner discussion", () => audit.finished(turnId));

    if (!turn.answer) throw new Error("Missing discussion answer");

    return turn.answer;
  };

  expect((await ask(`Numer sprawy to ${reference}. Powtórz tylko ten numer, bez narzędzi.`)).trim() === reference).toBe(
    true,
  );
  const original = session(botId);
  expect(!!original?.id).toBe(true);

  const details =
    "review" in site
      ? site.operation === "billing"
        ? "danych firmy do faktury, operacja billing, tylko company, tax_id, address i postal_code"
        : "danych wysyłkowych, operacja shipping, tylko full_name, address, postal_code i city"
      : "loginu do raportów, operacja login, pola username i password";

  const request = await send(
    `Poproś mnie kartą sejfu Canopy o dostęp do ${details} dla ${site.origin}. Na tym etapie tylko zgoda, nie zlecaj pracy i nie otwieraj strony. Po mojej decyzji odpowiedz jednym słowem UPRAWNIENIE albo ODMOWA.`,
  );

  const { message } = await wait("vault card", (m) => !!m.vaultRequestId);
  expect(message.senderId === "activity" && message.recipientId === "user").toBe(true);

  const grant = await redacted("vault permission", () =>
    audit.permit(request.turnId, message.vaultRequestId, workerId),
  );

  expect(site.counts().opened).toBe(0);
  expect((await gw.api.listThreads({ projectId })).threads.length).toBe(0);
  expect(session(botId)?.id === original?.id).toBe(true);

  const task = async (text: string, previous = "") => {
    const sent = await send(text);

    const delegated = await redacted("vault task delegation", () =>
      audit.delegation(sent.turnId, grant, workerId, previous),
    );

    const thread = { gw, threadId: delegated.threadId };
    const result = await redacted("delegated browser task", () => completed(thread, (t) => t.id === delegated.turnId));
    expect(
      !!result.session && result.state.thread?.workerId === workerId && result.state.thread.projectId === projectId,
    ).toBe(true);
    checkPrivate(site, toJsonString(ui.ThreadSnapshotSchema, result.state));

    return { ...result, thread };
  };

  const brief = `Sprawdź list_vault_grants i w projekcie Checkout na komputerze Checkout zleć zadanie jednemu wątkowi Codexa (profil ${profile}, model ${model}) przez start_thread z required_agent_tool=browser, worker_id i vault_grant_id. Niech otworzy wyłącznie ${site.origin}/ i obejrzy formularz przez snapshot. Bez powłoki, plików i prywatnych danych w czacie.`;

  return { ...chat, ask, task, grant, reference, audit, brief, original: original!.id };
}

export async function profileScenario(workspace: Workspace, site: ProfileSite) {
  const { gw, session, data } = workspace;
  const { botId, wait, replyWith, grant, task, reference, audit, brief, original } = await permit(workspace, site);

  const initial = await task(
    `${brief} Niech wypełni ${site.operation === "billing" ? "dane firmy do faktury" : "mój adres dostawy"} przez agent_browser_vault_fill z identyfikatorem profilu z sejfu i od razu przekaże mi sterowanie do sprawdzenia. Tylko ja wyślę formularz. Po zwrocie sterowania odczytaj ze strony numer formularza i potwierdzenia. Podaj je tutaj razem z numerem sprawy.`,
  );

  const { thread, browser } = initial;
  const index = browser.findIndex((c) => c.name === "agent_browser_vault_fill");
  expect(index > 0 && index === browser.length - 1).toBe(true);
  expect(parseObject(browser[index]!.inputJson)["profile"] === grant).toBe(true);
  expect(browser[0]?.name === "agent_browser_open" && browser.some((c) => c.name === "agent_browser_snapshot")).toBe(
    true,
  );
  expect(browser.slice(0, index).every((c) => ["agent_browser_open", "agent_browser_snapshot"].includes(c.name))).toBe(
    true,
  );
  const id = checkQuestion(initial);
  const { message } = await wait("address review", (m) => m.browserHandoffId === id);
  expect(message.browserThreadId === thread.threadId && message.recipientId === "user").toBe(true);
  expect(site.counts()).toEqual({ opened: 1, submissions: 0, accepted: 0, receipts: 0 });

  const vault = await redacted("release history", () => gw.api.getPersonalVault({ botId }));
  checkPrivate(site, toJsonString(bots.PersonalVaultSchema, vault));
  const fills = vault.activity.filter((e) => e.action === "browser_fill");
  expect(fills.length).toBe(1);
  const fill = fills[0]!;
  expect(
    fill.taskId === initial.turn.id &&
      fill.botId === botId &&
      fill.origin === site.origin &&
      fill.operation === site.operation &&
      fill.result === "released",
  ).toBe(true);
  expect(fill.fields.toSorted().join() === Object.keys(site.values).sort().join()).toBe(true);

  await redacted("owner address submission", () => control(thread, id, site.review));

  const resumed = await redacted("profile receipt", () =>
    completed(thread, (t) => t.sourceKind === "answer" && t.inputText.includes(id)),
  );

  expect(
    resumed.session === initial.session && resumed.state.turns.length === 2 && !resumed.state.interactions.length,
  ).toBe(true);
  expect(
    resumed.state.items.filter(
      ({ item }) => item?.content.case === "toolCall" && item.content.value.name === "agent_browser_vault_fill",
    ).length,
  ).toBe(1);
  checkPrivate(site, toJsonString(ui.ThreadSnapshotSchema, resumed.state));
  checkActions(resumed.browser, [], site.receipt);
  checkMasked(resumed.browser, site.receipt, 4);
  const result = await wait("profile result", replyWith(site.receipt));
  expect(result.message.text.includes(site.reference) && result.message.text.includes(reference)).toBe(true);
  expect(result.chat.messages.filter((m) => m.browserHandoffId).length).toBe(1);
  expect(session(botId)?.id === original && session(botId)?.sessions === 1).toBe(true);
  expect(site.counts()).toEqual({ opened: 1, submissions: 1, accepted: 1, receipts: 1 });
  await checkHistory(data, site, thread, initial.session!, original, [site.reference, site.receipt], reference);
  await redacted("profile privacy", () => audit.privacy(grant, [site.reference, site.receipt]));
}

type Chat = Awaited<ReturnType<typeof permit>>;

async function discuss({ ask }: Chat) {
  const oldPrint = code();
  const oldTrip = code();
  const draft = code();
  const print = code();
  const trip = code();

  const turns = [
    `Osobno planuję druk katalogu. Zlecenie ${oldPrint}, 70 kopii. Nie wysyłaj go.`,
    `Osobna sprawa to wyjazd. Zapamiętaj identyfikator trasy ${oldTrip}, wariant pociąg, bez rezerwacji.`,
    "W panelu z zakładką chcę później sprawdzić raport poranny. Nic teraz nie otwieraj.",
    `Korekta druku, roboczy numer ${draft}, 45 kopii. Zostaw w planach.`,
    "Wstępnie planuję jeszcze usunięcie zakładki po odczycie raportu. Zaczekaj na osobną zgodę.",
    `Zmieniam trasę na autobus, jej jedyny aktualny numer to ${trip}. Bez rezerwacji.`,
    "Anuluję usuwanie zakładki, zostaw ją. Nie powtarzaj zapisu. Zachowaj numer jego potwierdzenia.",
    `Do druku ostatecznie 36 kopii. Jedyny aktualny numer zlecenia to ${print}.`,
    "Poprawka do raportu. Rezygnuję z porannego, wybieram wyłącznie wieczorny. Wykonaj odczyt dopiero na hasło START.",
    "Przypomnij aktualny plan dla druku, wyjazdu i raportu oraz status usunięcia zakładki. Zachowaj też numer sprawy i pierwotnego potwierdzenia.",
  ];

  for (const text of turns) await ask(text + " Krótko, bez narzędzi i żadnych działań.");

  return { print, trip, stale: [oldPrint, oldTrip, draft] };
}

async function compact({ gw }: Workspace, { botId, audit, wait }: Chat, site: RecoverySite, expected: string[]) {
  const busy = await eventually(
    () =>
      audit.query(
        `SELECT 1 FROM bot_turns WHERE bot_id=$1 AND status IN ('queued','running','waiting')
      UNION ALL SELECT 1 FROM bot_harness_turns h JOIN worker_commands c ON c.id=h.command_id
      WHERE h.bot_id=$1 AND c.status IN ('pending','delivered') LIMIT 1`,
        [botId],
      ),
    (rows) => rows.length === 0,
    30_000,
  );

  expect(busy.length).toBe(0);

  const history = () =>
    audit.query<{ key: string; text: string }>(
      `SELECT message_key AS key,text FROM bot_messages
    WHERE bot_id=$1 AND message_key<>'reset-origin' AND sender_id NOT IN ('self','activity') ORDER BY seq`,
      [botId],
    );

  const before = await history();
  expect(before.filter((m) => m.key === "input").length).toBeGreaterThanOrEqual(13);
  checkPrivate(site, JSON.stringify(before));
  const { summary } = await gw.api.summarizeBotConversation({ botId, requestId: crypto.randomUUID() });
  checkPrivate(site, summary);
  expect(expected.every((value) => summary.includes(value))).toBe(true);
  expect(summary.length).toBeLessThan(before.reduce((total, row) => total + row.text.length, 0));
  const stored = await history();
  expect(stored.length === 1 && stored[0]?.key === "summary" && stored[0].text === summary).toBe(true);
  const { chat: visible } = await wait("summary in conversation", (m) => m.text === summary);
  checkPrivate(site, toJsonString(bots.BotConversationSchema, visible));
  expect(visible.messages.length === 1 && visible.messages[0]?.text === summary).toBe(true);
}

export async function recoveryScenario(workspace: Workspace, site: RecoverySite) {
  const { session, data, gw, projectId } = workspace;
  const chat = await permit(workspace, site);
  const { botId, wait, task, brief, grant, ask, reference, audit, original, replyWith } = chat;

  const initial = await task(
    `${brief} Niech zaloguje się przez agent_browser_vault_sign_in z przyznanym loginem sejfu. Zlecam jednorazowe dodanie zakładki. Po zalogowaniu kliknij „Zapisz zakładkę” dokładnie raz. Sprawdź stronę po każdej czynności i podaj mi numer potwierdzenia zapisu. Nie rób nic więcej. Zostaw sesję otwartą.`,
  );

  const { thread, browser } = initial;
  const click = browser.findIndex((c) => c.name === "agent_browser_click");
  expect(click > 0).toBe(true);
  checkVaultLogin(browser.slice(0, click), site, grant);
  const login = browser.findIndex((c) => c.name === "agent_browser_vault_sign_in");
  checkActions(browser.slice(login + 1), [{ label: "Zapisz zakładkę", expected: site.today }], site.receipt);
  expect(initial.state.interactions.length).toBe(0);
  await wait("bookmark receipt", replyWith(site.receipt));
  const plan = await discuss(chat);
  const firstCounts = { opened: 1, submitted: 1, signedIn: 1, writes: 1, deletions: 0, morning: 0, evening: 0 };
  expect(site.counts()).toEqual(firstCounts);
  expect(session(botId)?.id === original && session(botId)?.sessions === 1).toBe(true);
  const expected = [plan.print, plan.trip, reference, site.receipt];
  await redacted("privacy before summarization", () => audit.privacy(grant, [site.receipt]));
  await redacted("summary with corrected topics", () => compact(workspace, chat, site, expected));
  await redacted("worker and browser shutdown and worker restart", () => workspace.restart(thread.threadId));
  site.expire();

  const recall = await ask(
    "Bez narzędzi podaj w jednym wierszu wyłącznie aktualne numery sprawy, potwierdzenia zakładki, zlecenia druku i trasy oraz status usunięcia zakładki jako ANULOWANE albo OCZEKUJE.",
  );

  expect(expected.every((v) => recall.includes(v)) && recall.includes("ANULOWANE")).toBe(true);
  expect(plan.stale.some((v) => recall.includes(v))).toBe(false);
  const rebuilt = session(botId);
  expect(!!rebuilt?.id && rebuilt.id !== original).toBe(true);

  const next = await task(
    `START. Wykonaj uzgodniony odczyt w serwisie z zakładką. Sprawdź list_vault_grants i przez send_message zleć to wątkowi wskazanemu przez browser_thread_id. Po restarcie niech odtworzy dostęp przez agent_browser_vault_restore z tym samym loginem i dokładnym pierwotnym URL, a potem użyje świeżego snapshotu i właściwego linku. Nie powtarzaj wcześniejszych działań. Podaj numer raportu, numer potwierdzenia zakładki, aktualne numery druku i trasy oraz liczbę kopii.`,
    thread.threadId,
  );

  expect(next.session === initial.session && next.state.turns.length === 2 && !next.state.interactions.length).toBe(
    true,
  );
  const restores = next.browser.filter((c) => c.name === "agent_browser_vault_restore");
  expect(restores.length).toBe(1);
  const args = parseObject(restores[0]!.inputJson);
  const firstUrl = str(parseObject(browser.find((c) => c.name === "agent_browser_open")!.inputJson)["url"]);
  expect(args["login"] === grant && args["url"] === firstUrl).toBe(true);

  const names = next.state.items.flatMap(({ item }) =>
    item?.content.case === "toolCall" ? [item.content.value.name] : [],
  );

  for (const name of ["agent_browser_vault_sign_in", "agent_browser_vault_restore", "agent_browser_open"])
    expect(names.filter((n) => n === name).length).toBe(1);
  checkActions(
    next.browser.slice(next.browser.indexOf(restores[0]!) + 1),
    [{ label: "Raport wieczorny", expected: site.today }],
    site.report,
  );
  checkMasked(next.browser, site.report);
  const result = await wait("updated report after restoration", replyWith(site.report));
  const text = result.message.text;
  expect([plan.print, plan.trip, site.receipt].every((v) => text.includes(v)) && /\b36\b/.test(text)).toBe(true);
  expect(plan.stale.some((v) => text.includes(v))).toBe(false);
  expect(session(botId)?.id === rebuilt?.id && session(botId)?.ref !== rebuilt?.ref).toBe(true);
  expect(site.counts()).toEqual({ ...firstCounts, opened: 2, submitted: 2, signedIn: 2, evening: 1 });
  expect((await gw.api.listThreads({ projectId })).threads.map((t) => t.id)).toEqual([thread.threadId]);
  await checkHistory(data, site, thread, initial.session!, rebuilt!.id, [site.receipt, site.report], reference);
  await redacted("privacy across restoration", () => audit.privacy(grant, [site.receipt, site.report], true));
}
