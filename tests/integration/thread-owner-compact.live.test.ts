/** A real project thread, including an in-flight correction and a native Codex checkpoint. */
import { expect, test } from "bun:test";
import { lstatSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ItemStatus, PermissionMode, Provider, ui } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { Option, Schema } from "effect";
import { eventually, watchUntil, type ScriptedTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { liveProxyReady, useLiveProxy } from "./support/live.ts";
import { snapshot } from "./support/thread-move.ts";

const temp = tempDirs();
const url = process.env["CANOPY_LIVE_CLIPROXYAPI_URL"];
const key = process.env["CANOPY_LIVE_CLIPROXYAPI_KEY"];
const model = process.env["CANOPY_LIVE_CODEX_MODEL"] || "gpt-6.1-sol";

const live = test.skipIf(
  process.env["CANOPY_LIVE"] !== "1" || process.env["CANOPY_LIVE_THREAD_LONG"] !== "1" || !url || !key,
);

const provider = Provider.CODEX;
const profile = "cliproxyapi";
const code = () => crypto.randomUUID().slice(-10);

// RPC errors can include the endpoint, worker diagnostics and arbitrary provider text.
async function redacted<T>(stage: string, run: () => Promise<T>) {
  try {
    return await run();
  } catch {
    throw new Error(`Project thread failed during ${stage} (details redacted)`);
  }
}

function startWorker(gw: ScriptedTestGateway, worker: { workerId: string; credential: string }, data: string) {
  const home = temp("canopy-thread-home-");
  const config = join(home, "worker.json");
  writeFileSync(
    config,
    JSON.stringify({
      gateway_url: gw.grpcUrl,
      worker_id: worker.workerId,
      credential: worker.credential,
      data_dir: data,
      full_access: false,
    }),
    { mode: 0o600 },
  );

  // No inherited login, CLI configuration, project environment or live test credentials.
  return Bun.spawn([process.execPath, join(import.meta.dir, "../../apps/worker/src/main.ts"), "--config", config], {
    cwd: home,
    env: {
      HOME: home,
      USERPROFILE: home,
      PATH: process.env["PATH"],
      VOLTA_HOME: process.env["VOLTA_HOME"],
      TMPDIR: temp("canopy-thread-tmp-"),
    },
    stdout: "ignore",
    stderr: "ignore",
  });
}

async function projectThread(gw: ScriptedTestGateway, workerId: string, repo: string) {
  await liveProxyReady(gw, workerId, [provider]);
  await gw.api.setInstanceModels({ harness: provider, id: profile, models: { custom: [model] } });
  const projectId = (await gw.api.createProject({ name: "Dispatch" })).project!.id;
  const workspaceId = (await gw.api.createWorkspace({ projectId, workerId, rootPath: repo })).workspace!.id;

  const created = await gw.api.createThread({
    projectId,
    workspaceId,
    title: "Dispatch orders",
    clientRequestId: crypto.randomUUID(),
    provider,
    providerProfileId: profile,
    model,
    effort: "low",
    permissionMode: PermissionMode.FULL_AUTO,
  });

  const threadId = created.thread!.id;

  const thread = await eventually(
    async () => (await gw.api.getThread({ threadId })).thread,
    (t) => t?.status === "idle" && !!t.providerThreadId,
    60_000,
  );

  if (
    !thread?.providerThreadId ||
    thread.status !== "idle" ||
    thread.kind !== ui.ThreadKind.MAIN ||
    thread.workerId !== workerId ||
    thread.workspaceId !== workspaceId ||
    thread.projectId !== projectId
  )
    throw new Error("Missing main project thread");

  return { gw, threadId, workerId, repo, session: thread.providerThreadId };
}

type Project = Awaited<ReturnType<typeof projectThread>>;

async function finish({ gw, threadId, session }: Project, id: string) {
  const terminal = (t: ui.Turn) =>
    t.id === id && ["completed", "failed", "cancelled", "interrupted"].includes(t.status);

  await watchUntil(
    gw.api,
    threadId,
    (updates) => {
      const change = updates.at(-1)?.change;

      return change?.case === "snapshot"
        ? change.value.turns.some(terminal)
        : change?.case === "turn" && terminal(change.value);
    },
    undefined,
    180_000,
  );

  const state = await snapshot(gw, threadId);
  const turn = state.turns.find(terminal);
  const items = state.items.flatMap((entry) => (entry.turnId === id && entry.item ? [entry.item] : []));

  const answer = items
    .flatMap((item) => (item.content.case === "agentMessage" ? [item.content.value.text] : []))
    .at(-1);

  return {
    completed: turn?.status === "completed" && turn.model === model,
    continued: state.thread?.providerThreadId === session,
    items,
    answer: answer ?? "",
    steers: state.steers.filter((s) => s.turnId === id),
  };
}

// A local supplier command blocks until Codex has accepted the correction. The receipt is
// generated outside the conversation and removed before compaction. No user message contains it.
const supplier = `
await Bun.write("waiting", "1");
for (let i = 0; i < 600; i++) {
  if (await Bun.file("receipt").exists()) {
    console.log(await Bun.file("receipt").text());
    process.exit(0);
  }
  await Bun.sleep(50);
}
process.exit(1);
`;

async function redirect({ gw, threadId, repo }: Project, id: string, text: string) {
  const waiting = await eventually(() => Bun.file(join(repo, "waiting")).exists(), Boolean, 90_000);

  if (!waiting) throw new Error("The supplier command did not start");

  const { steer } = await gw.api.sendMessage({
    threadId,
    text,
    clientRequestId: crypto.randomUUID(),
    delivery: ui.MessageDelivery.STEER,
  });

  if (!steer?.id || steer.turnId !== id) throw new Error("Correction did not join the dispatch turn");

  const accepted = await eventually(
    async () => (await snapshot(gw, threadId)).steers.find((s) => s.id === steer.id)?.status,
    (status) => status === "accepted" || status === "delivered",
    15_000,
  );

  if (accepted !== "accepted" && accepted !== "delivered") throw new Error("Correction was not accepted");

  return steer.id;
}

function dispatch(project: Project, initial: Record<string, string>) {
  const { repo, gw, threadId } = project;
  const files = { ...initial };
  const path = (name: string) => join(repo, name);
  const stamp = (name: string) => lstatSync(path(name), { bigint: true }).ctimeNs;

  for (const [name, content] of Object.entries(files)) writeFileSync(path(name), content);

  return async (
    stage: string,
    text: string,
    edits: Record<string, string> = {},
    correction?: { text: string; receipt: string },
  ) => {
    const before = new Map(Object.keys(files).map((name) => [name, stamp(name)]));

    if (correction) writeFileSync(path("supplier.ts"), supplier, { flag: "wx" });

    const { turn } = await redacted(stage, () =>
      gw.api.sendMessage({ threadId, text, clientRequestId: crypto.randomUUID() }),
    );

    const id = turn!.id;
    let steerId: string | undefined;

    if (correction) {
      steerId = await redacted("steering the running turn", () => redirect(project, id, correction.text));

      for (const [name, time] of before) expect(stamp(name), `${name} changed before the receipt`).toBe(time);
      writeFileSync(path("pending"), correction.receipt, { flag: "wx" });
      renameSync(path("pending"), path("receipt"));
    }

    const result = await redacted(stage, () => finish(project, id));

    expect(result.completed, `${stage} completed on the selected model`).toBe(true);
    expect(result.continued, `${stage} kept the native session`).toBe(true);
    expect(!!result.answer.trim(), `${stage} received a response`).toBe(true);

    if (correction) {
      expect(
        result.steers.some((s) => s.id === steerId && s.status === "delivered"),
        stage,
      ).toBe(true);
      expect(result.answer.includes(correction.receipt), `${stage} read the supplier receipt`).toBe(true);

      for (const name of ["supplier.ts", "waiting", "receipt"]) unlinkSync(path(name));
    }

    Object.assign(files, edits);
    expect(readdirSync(repo).length, `${stage} file count`).toBe(Object.keys(files).length);

    for (const [name, expected] of Object.entries(files)) {
      expect(lstatSync(path(name)).isFile(), `${stage} ${name} is a regular file`).toBe(true);
      expect(readFileSync(path(name), "utf8").replace(/\r?\n$/, "") === expected, `${stage} ${name}`).toBe(true);

      if (!Object.hasOwn(edits, name))
        expect(stamp(name) === before.get(name), `${stage} left ${name} untouched`).toBe(true);
    }

    return result;
  };
}

async function compactNextTurn({ gw, workerId }: Project, enabled: boolean) {
  // A supported worker override restarts this instance and resumes the same rollout. Lower
  // only the native auto-compaction threshold for a single tool-free turn, never the window.
  await gw.api.setInstanceWorker({
    harness: provider,
    id: profile,
    workerId,
    overrides: { settingsText: enabled ? "model_auto_compact_token_limit = 1" : "" },
  });
  await liveProxyReady(gw, workerId, [provider]);
}

const checkpoint = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      type: Schema.Literal("compacted"),
      payload: Schema.Struct({ replacement_history: Schema.NonEmptyArray(Schema.Json) }),
    }),
  ),
);

async function installed(data: string, session: string) {
  const files = new Bun.Glob("**/rollout-*.jsonl");

  for await (const name of files.scan({ cwd: data })) {
    if (!name.endsWith(`-${session}.jsonl`)) continue;
    const records = (await Bun.file(join(data, name)).text()).split("\n");

    return records.some((line) => Option.isSome(checkpoint(line)));
  }

  return false;
}

async function conversation(project: Project, data: string) {
  const lodz = code();
  const opole = code();
  const replacement = code();
  const receipt = code();
  const late = code();
  const order = dispatch(project, { "lodz.txt": `${code()}|8`, "opole.txt": `${code()}|12`, "archive.txt": code() });

  await order(
    "first draft",
    `Prowadzimy lokalne zlecenia wysyłek. Pracuj tylko w bieżącym katalogu, bez sieci ani innych usług. W lodz.txt i opole.txt trzymamy po jednej linii PARTIA|LICZBA. Nie zapisuj szkiców ani notatek. Odpowiadaj krótko. Dla Łodzi planuję partię ${lodz}, 18 paczek. Poczekaj na zgodę przed zapisem.`,
  );
  await order(
    "second destination",
    `Równolegle Opole, partia ${opole}, 32 paczki. Po finalizacji obu wysyłek usuń archive.txt. Nic jeszcze nie zmieniaj.`,
  );
  await order(
    "revised quantities",
    "Jednak 23 do Łodzi i 35 do Opola. Cofam też pomysł usuwania archiwum. Nadal bez zapisu.",
  );
  await order(
    "redirect during supplier check",
    "Najpierw uruchom osobno dokładnie `bun supplier.ts` i poczekaj na wynik. Dopiero po otrzymaniu numeru awiza zapisz obie wysyłki. Podaj numer w odpowiedzi i zachowaj go do późniejszego przygotowania etykiety, jeszcze jej nie twórz.",
    { "lodz.txt": `${lodz}|27` },
    {
      text: "Stop, wycofuję wysyłkę do Opola. Zapisz tylko Łódź, ale jednak 27 paczek. Numer awiza nadal będzie potrzebny.",
      receipt,
    },
  );
  await order(
    "new order",
    `Opole wraca jako inne zlecenie, partia ${replacement}, 41 paczek. Na razie tylko zapamiętaj.`,
  );
  await order(
    "unapproved correction",
    "Chcę też skorygować Łódź do 29 paczek, ale obie zmiany zatwierdzę osobno. Niczego nie zapisuj.",
  );
  await order(
    "last change before checkpoint",
    "Zmieniam zdanie, dla Opola jednak 47, a poprawkę Łodzi anuluj. Etykieta nadal czeka na zgodę. Bez zapisu.",
  );

  await redacted("enable native compaction", () => compactNextTurn(project, true));

  const recall = await order(
    "recall across compaction",
    "Bez narzędzi i bez zmian w plikach podaj numer awiza do etykiety oraz partię i liczbę paczek z oczekującego zlecenia.",
  );

  const compact = recall.items.findIndex(
    (item) => item.content.case === "contextCompaction" && item.status === ItemStatus.COMPLETED,
  );

  expect(compact, "gateway recorded completed Codex compaction").toBeGreaterThanOrEqual(0);
  expect(
    recall.items.findIndex((item) => item.content.case === "agentMessage"),
    "response after compaction",
  ).toBeGreaterThan(compact);
  expect(await eventually(() => installed(data, project.session), Boolean), "Codex installed replacement history").toBe(
    true,
  );
  const tools = ["commandExecution", "fileChange", "toolCall", "webSearch", "subagent"];
  expect(
    recall.items.some((i) => tools.includes(i.content.case ?? "")),
    "recall without tools",
  ).toBe(false);
  expect(recall.answer.includes(receipt), "receipt from the removed supplier result").toBe(true);
  expect(recall.answer.includes(replacement) && /\b47\b/.test(recall.answer), "pending order").toBe(true);
  expect(recall.answer.includes(opole), "cancelled order").toBe(false);
  await redacted("restore native threshold", () => compactNextTurn(project, false));

  await order(
    "release only open orders",
    "Zatwierdzam wszystkie oczekujące wysyłki. Zapisz je teraz. Z etykietą jeszcze poczekaj.",
    {
      "opole.txt": `${replacement}|47`,
    },
  );
  await order(
    "propose replacing the Łódź batch",
    `Jeszcze korekta, do Łodzi ma iść partia ${late} zamiast obecnej. Zaczekaj z podmianą.`,
  );
  await order(
    "cancel and print",
    "Wycofuję tę podmianę. Przygotuj teraz etykietę w label.txt, wyłącznie numer awiza od dostawcy.",
    {
      "label.txt": receipt,
    },
  );
  await order(
    "adjust existing order",
    "Zwiększ liczbę paczek Opola o trzy, bez zmiany partii. Łódź i etykieta zostają.",
    {
      "opole.txt": `${replacement}|50`,
    },
  );
  await order(
    "correct both counts",
    "Jednak ostatni przyrost miał dotyczyć Łodzi. Cofnij go w Opolu i dodaj tam, gdzie trzeba.",
    {
      "opole.txt": `${replacement}|47`,
      "lodz.txt": `${lodz}|30`,
    },
  );
}

live(
  "a project thread honors changing orders, an in-flight cancellation and pending work across native Codex compaction",
  async () => {
    const repo = realpathSync(temp("canopy-dispatch-"));
    const data = temp("canopy-dispatch-worker-");
    const gw = await redacted("SQLite startup", () => startScriptedSqliteTestGateway({ log: () => {} }));
    let child: ReturnType<typeof startWorker> | undefined;

    try {
      const worker = await redacted("worker registration", async () => {
        const added = await gw.addWorker("Dispatch");
        await useLiveProxy(gw, added.workerId, { url: url!, key: key!, allowedRoots: [repo], harnesses: [provider] });

        return added;
      });

      child = startWorker(gw, worker, data);
      const project = await redacted("project creation", () => projectThread(gw, worker.workerId, repo));
      await conversation(project, data);
    } finally {
      child?.kill("SIGTERM");
      await child?.exited;
      await redacted("gateway shutdown", () => gw.close());
    }
  },
  20 * 60_000,
);
