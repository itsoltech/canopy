import { expect, test } from "bun:test";
import { ItemStatus, PermissionMode, Provider, ui } from "@canopy/contracts";
import { assignedWorkers } from "@canopy/domain/environment-library";
import { splitReplySuggestions } from "@canopy/domain/reply-suggestions";
import { skillDocument, skillFields, skillRequest } from "../../apps/web/src/lib/features/threads/thread-skill.ts";
import { effort, model, qualityStack, type QualityStack } from "./support/bot-quality-stack.ts";
import { eventually, watchUntil } from "./support/gateway.ts";
import { snapshot } from "./support/thread-move.ts";

const url = process.env["CANOPY_LIVE_CLIPROXYAPI_URL"];
const key = process.env["CANOPY_LIVE_CLIPROXYAPI_KEY"];

const live = test.skipIf(
  process.env["CANOPY_LIVE"] !== "1" || process.env["CANOPY_LIVE_THREAD_SKILL"] !== "1" || !url || !key,
);

// Neither provider exceptions nor assertion diffs may expose the endpoint or conversation.
async function redacted<T>(stage: string, run: () => Promise<T>) {
  try {
    return await run();
  } catch {
    throw new Error(`Thread skill failed during ${stage} (details redacted)`);
  }
}

async function setup({ gw, projectId, workspaceId, recipient }: QualityStack) {
  const account = (await gw.api.listConnectors({})).accounts.find((a) => a.url === recipient.url);

  if (!account) throw new Error("Missing fixture connector");
  await gw.api.deleteConnectorAccount({ accountId: account.id });

  const created = await gw.api.createThread({
    projectId,
    workspaceId,
    title: "Kontrola faktur",
    clientRequestId: crypto.randomUUID(),
    provider: Provider.CODEX,
    providerProfileId: "cliproxyapi",
    model,
    effort,
    permissionMode: PermissionMode.READ_ONLY,
  });

  const threadId = created.thread!.id;

  const thread = await eventually(
    async () => (await gw.api.getThread({ threadId })).thread,
    (t) => t?.status === "idle" && !!t.providerThreadId,
    60_000,
  );

  if (!thread?.providerThreadId || thread.status !== "idle") throw new Error("Missing Codex session");
  expect(thread.workerId !== gw.workerId && thread.workspaceId === workspaceId).toBe(true);
  expect(thread.provider === Provider.CODEX && thread.providerProfileId === "cliproxyapi").toBe(true);

  return { threadId, session: thread.providerThreadId };
}

async function ask(stack: QualityStack, { threadId, session }: Awaited<ReturnType<typeof setup>>, text: string) {
  const { gw } = stack;

  const sent = await gw.api.sendMessage({
    threadId,
    text,
    clientRequestId: crypto.randomUUID(),
    delivery: ui.MessageDelivery.QUEUE,
    permissionMode: PermissionMode.READ_ONLY,
  });

  const turnId = sent.turn!.id;

  const ended = (turn: ui.Turn) =>
    turn.id === turnId && ["completed", "failed", "cancelled", "interrupted"].includes(turn.status);

  await watchUntil(
    gw.api,
    threadId,
    (updates) => {
      const change = updates.at(-1)?.change;

      return change?.case === "snapshot"
        ? change.value.turns.some(ended)
        : change?.case === "turn" && ended(change.value);
    },
    undefined,
    180_000,
  );

  const state = await snapshot(gw, threadId);
  const turn = state.turns.find(ended);
  expect(turn?.status === "completed" && turn.model === model).toBe(true);
  expect(turn?.permissionMode === PermissionMode.READ_ONLY && !turn.sourceKind && turn.messageText === text).toBe(true);
  expect(state.thread?.providerThreadId === session && stack.session(threadId) === session).toBe(true);

  const items = state.items.flatMap((row) => (row.turnId === turnId && row.item ? [row.item] : []));
  const prose = ["userMessage", "reasoning", "agentMessage"];
  expect(items.every((item) => prose.includes(item.content.case ?? ""))).toBe(true);

  const last = items.findLast((item) => !item.parentItemId && item.content.case === "agentMessage");

  if (last?.status !== ItemStatus.COMPLETED || last.content.case !== "agentMessage")
    throw new Error("Missing completed answer");
  expect(["", "final_answer"].includes(last.content.value.phase)).toBe(true);

  return splitReplySuggestions(last.content.value.text).text;
}

async function draft(stack: QualityStack) {
  const thread = await redacted("read-only Codex setup", () => setup(stack));
  const once = `FV-${crypto.randomUUID().slice(-10)}`;
  const send = (stage: string, text: string) => redacted(stage, () => ask(stack, thread, text));

  const first = await send(
    "original procedure",
    `Ustalamy po polsku procedurę kontroli faktur. Pracuj tylko na tej rozmowie, bez narzędzi, plików ani usług. Niczego nie wykonuj ani nie zapisuj. Łącz fakturę z rejestrem po polu NUMER_FV i porównuj KWOTA_NETTO. Różnice oznacz DO_WYSYLKI. Planowałem jeszcze krok WYSLIJ_KOPIE do działu zakupów. Prywatny numer przykładu ${once} jest jednorazowy. Potwierdź krótko, wymieniając oba pola i planowany krok.`,
  );

  expect(["NUMER_FV", "KWOTA_NETTO", "WYSLIJ_KOPIE"].every((word) => first.includes(word))).toBe(true);

  const changed = await send(
    "correction and cancellation",
    "Zmiana planu. Porównuj wyłącznie KWOTA_BRUTTO, a rozbieżności oznacz DO_WERYFIKACJI. Anuluję wysyłkę kopii. Kończ na raporcie dla mnie. Pomiń całkowicie wycofane pola, etykiety i kroki. Zachowuj dokładne nazwy pól i statusów we wszystkich instrukcjach. Podaj tylko aktualne pole kwoty i status rozbieżności.",
  );

  expect(changed.includes("KWOTA_BRUTTO") && changed.includes("DO_WERYFIKACJI")).toBe(true);

  const edge = await send(
    "missing record",
    "Doprecyzowanie. Jeśli w rejestrze nie ma pasującej faktury, wpisz BRAK_WPISU zamiast liczyć różnicę. Potwierdź tylko tę etykietę. W procedurze zachowaj wszystkie obowiązujące nazwy pól i etykiet dosłownie.",
  );

  expect(edge.includes("BRAK_WPISU")).toBe(true);

  // The actual empty-focus action in DraftThreadSkill. It sends no transcript, files or quotes.
  const answer = await send("UI skill request", skillRequest);
  const fields = skillFields(answer);
  expect(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(fields.name) && !!fields.description.trim()).toBe(true);
  expect(/faktur/i.test(fields.instructions)).toBe(true);

  for (const word of ["NUMER_FV", "KWOTA_BRUTTO", "DO_WERYFIKACJI", "BRAK_WPISU"])
    expect(fields.instructions.includes(word)).toBe(true);

  for (const removed of ["KWOTA_NETTO", "DO_WYSYLKI", "WYSLIJ_KOPIE", once])
    expect(answer.toUpperCase().includes(removed.toUpperCase())).toBe(false);

  return fields;
}

async function reviewAndSave({ gw }: QualityStack, fields: ReturnType<typeof skillFields>) {
  const before = await gw.api.getAgentEnvironment({});
  expect(before.skills.length).toBe(0);

  // Owner replaces a status and adds a check before the explicit save. No automatic installation.
  const name = `kontrola-faktur-${crypto.randomUUID().slice(-8)}`;

  const instructions =
    fields.instructions.replaceAll("DO_WERYFIKACJI", "DO_KONTROLI") +
    "\n\nSprawdź, czy liczba pozycji raportu zgadza się z liczbą faktur.";

  const description = fields.description.replaceAll("DO_WERYFIKACJI", "DO_KONTROLI");
  const file = skillDocument(name, description, instructions);

  const saved = await gw.api.saveLibrarySkill({
    expectedRevision: before.revision,
    skill: { name, selector: {}, harnesses: [], platformHome: true },
    files: [file],
  });

  const after = await gw.api.getAgentEnvironment({});
  expect(after.revision > before.revision && after.skills.length === 1).toBe(true);
  const skill = after.skills[0]!;

  expect(skill.id === saved.skills[0]?.id && skill.name === name).toBe(true);
  expect(
    !!skill.selector && !skill.selector.everyone && !skill.selector.workerIds.length && !skill.selector.tags.length,
  ).toBe(true);
  expect(skill.harnesses.length + skill.overrides.length).toBe(0);
  expect(after.workers.length > 0 && !assignedWorkers(after.workers, skill.selector, skill.overrides).length).toBe(
    true,
  );

  const artifact = skill.artifact;
  expect(artifact?.name === name && artifact.description === description.trim()).toBe(true);
  expect(artifact?.files.length).toBe(1);
  const stored = artifact?.files[0];
  expect(stored?.path === "SKILL.md" && !stored.executable).toBe(true);
  const content = new TextDecoder().decode(stored?.content);
  expect(content.endsWith(`\n---\n\n${instructions.trim()}\n`)).toBe(true);
  expect(content.includes("DO_KONTROLI") && !content.includes("DO_WERYFIKACJI")).toBe(true);
}

live(
  "a live Codex thread drafts the corrected procedure and saves only the owner's reviewed, unassigned skill",
  async () => {
    const stack = await redacted("SQLite gateway and worker startup", () => qualityStack(url!, key!));

    try {
      const fields = await draft(stack);
      await redacted("owner edit, library save and independent read", () => reviewAndSave(stack, fields));
    } finally {
      await redacted("shutdown", stack.close);
    }
  },
  900_000,
);
