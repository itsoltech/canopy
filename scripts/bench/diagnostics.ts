import { Database } from "bun:sqlite";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { randomBytes } from "node:crypto";
import { createClient } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import { ui } from "@canopy/contracts";
import { diagnosticsProcess } from "./diagnostics-process.ts";
import { seedBenchmark } from "./diagnostics-seed.ts";
import { diagnosticsWorker, startSeededWorker } from "./diagnostics-worker-process.ts";
import { seedDiagnosticsHistory } from "./seed-diagnostics-history.ts";
import { diagnosticsLoad, type DiagnosticsPhase } from "./diagnostics-load.ts";
import { diagnosticsContention } from "./diagnostics-contention.ts";
import { monitorHost, waitForSystemJobs } from "./diagnostics-host.ts";
import { diagnosticsStorage, diagnosticsWrites } from "./diagnostics-storage.ts";
import { assertSameScope, swapDisabledStage } from "./diagnostics-scope.ts";
import { fixtureIdentity } from "./diagnostics-fixture.ts";
import { clientTransport, benchClients } from "./diagnostics-clients.ts";
import { selectedPhases } from "./diagnostics-phases.ts";

/** Isolated SQLite databases and alternating AB/BA pairs; host noise invalidates the entire pair. */
const forbidden = new Set([17443, 5180, 8444, 17444, 17445, 3000, 7443, 7432, 4443, 7444, 5291, 8081]);
const gatewayPort = Number(process.env["CANOPY_BENCH_GATEWAY_PORT"] ?? 18192);

if (!Number.isInteger(gatewayPort) || gatewayPort < 1024 || gatewayPort > 65535 || forbidden.has(gatewayPort))
  throw new Error("Choose an unused non-reserved benchmark port");

const idleMs = Number(process.env["CANOPY_BENCH_IDLE_MS"] ?? 600_000);
const loadMs = Number(process.env["CANOPY_BENCH_LOAD_MS"] ?? 120_000);
const series = Number(process.env["CANOPY_BENCH_SERIES"] ?? 5);

const short =
  ["2", "3", "4", "5", "6"].includes(process.env["CANOPY_BENCH_STAGE"] ?? "") &&
  process.env["CANOPY_BENCH_SHORT"] === "1";

const minimumContentionMs = short ? 90_000 : 140_000;

if (
  process.env["CANOPY_BENCH_ONLY_PHASE"] !== "steady" &&
  (process.env["CANOPY_BENCH_CONTENTION"] === "1" || process.env["CANOPY_BENCH_ALL_PHASES"] === "1") &&
  loadMs < minimumContentionMs
)
  throw new Error(`Contention phases need at least ${minimumContentionMs / 1000} seconds`);

const token = randomBytes(32).toString("hex");
const key = randomBytes(32).toString("base64");
let active: Awaited<ReturnType<typeof diagnosticsProcess>> | undefined;
let worker: Awaited<ReturnType<typeof diagnosticsWorker>> | undefined;
let attempt = 0;
let host: Awaited<ReturnType<typeof monitorHost>> | undefined;
const shutdown = new AbortController();

for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => shutdown.abort(new Error("Benchmark stopped by its owner")));

function assertRunning() {
  shutdown.signal.throwIfAborted();
  host?.assertQuiet();
}

async function closeProcesses() {
  const currentWorker = worker;
  const currentGateway = active;
  worker = undefined;
  active = undefined;

  try {
    await currentWorker?.close();
  } finally {
    await currentGateway?.close();
  }
}

async function command(args: string[], env = process.env) {
  const child = Bun.spawn(args, { env, stdout: "pipe", stderr: "inherit" });
  const output = await new Response(child.stdout).text();

  if (await child.exited) throw new Error("Benchmark subprocess failed");

  return output;
}

function checkpoint(database: string) {
  if (process.env["CANOPY_BENCH_CHECKPOINT"] !== "1") return;
  using db = new Database(database, { readwrite: true });
  db.exec("PRAGMA busy_timeout=5000");

  if (db.query<{ busy: number }, []>("PRAGMA wal_checkpoint(FULL)").get()?.busy)
    throw new Error("Could not checkpoint the benchmark database");
}

async function measuredGateway(env: Record<string, string | undefined>, series: number, on: boolean) {
  const started = performance.now();
  const gateway = await diagnosticsProcess(env);
  const startupMs = performance.now() - started;
  console.info(
    JSON.stringify({
      phase: "startup",
      series,
      attempt,
      on,
      startupMs,
      ...(await gateway.run("sample")),
    }),
  );

  return gateway;
}

function benchmarkApi() {
  return createClient(
    ui.GatewayService,
    clientTransport(
      createGrpcTransport({
        baseUrl: `http://127.0.0.1:${gatewayPort}`,
        interceptors: [
          (next) => (request) => {
            request.header.set("authorization", `Bearer ${token}`);

            return next(request);
          },
        ],
      }),
    ),
  );
}

async function waitForRestore(api: ReturnType<typeof benchmarkApi>) {
  if (process.env["CANOPY_BENCH_SOURCE_ROOT"]) return;
  const deadline = Date.now() + 30_000;

  while ((await api.getComputerDiagnostics({ limit: 1 })).restoring) {
    assertRunning();

    if (Date.now() > deadline) throw new Error("Background restore did not complete");
    await Bun.sleep(10);
  }
}

async function recordAffinity(gateway: number, worker: number, pair: number, on: boolean) {
  if (swapDisabledStage()) {
    await assertSameScope(gateway);
    await assertSameScope(worker);
  }

  console.info(
    JSON.stringify({
      phase: "affinity",
      series: pair,
      attempt,
      on,
      gateway: (await command(["taskset", "-pc", String(gateway)])).trim(),
      worker: (await command(["taskset", "-pc", String(worker)])).trim(),
    }),
  );
}

async function resourceHeap(phase: string, on: boolean, series: number) {
  if (process.env["CANOPY_BENCH_RESOURCES"] !== "1" || !active) return;
  console.info(JSON.stringify({ phase, series, attempt, on, ...(await active.run("gc")) }));
}

async function run(on: boolean, index: number) {
  assertRunning();
  const database = join(directory, `diagnostics_${index}_${Number(on)}_${attempt}.sqlite`);
  await bootstrapSqlite({ sqlitePath: database });

  const env = {
    ...process.env,
    CANOPY_SQLITE_PATH: database,
    CANOPY_SECRETS_KEY: key,
    CANOPY_UI_SERVICE_TOKEN: token,
    CANOPY_PORT: String(gatewayPort),
    CANOPY_BENCH_DIAGNOSTICS: String(Number(on && process.env["CANOPY_BENCH_CONTROL"] !== "1")),
  };

  const seed = await seedBenchmark(env);

  if (process.env["CANOPY_BENCH_HISTORY"] === "1" && !process.env["CANOPY_BENCH_SOURCE_ROOT"])
    console.info(JSON.stringify({ history: await seedDiagnosticsHistory(env) }));
  fixtureIdentity(database, index + 1, attempt, on, env.CANOPY_BENCH_DIAGNOSTICS === "1");
  checkpoint(database);
  active = await measuredGateway(env, index + 1, on);
  worker = await startSeededWorker(env, gatewayPort, seed);

  await recordAffinity(active.pid, worker.pid, index + 1, on);

  const api = benchmarkApi();

  await waitForRestore(api);

  const stopClients = await benchClients(
    api,
    env.CANOPY_BENCH_DIAGNOSTICS === "1",
    host ? AbortSignal.any([host.signal, shutdown.signal]) : shutdown.signal,
  );

  console.info(
    JSON.stringify({ phase: "background_restore", series: index + 1, attempt, on, ...(await active.run("sample")) }),
  );

  await resourceHeap("restored_heap_gc", on, index + 1);

  // Warm runtime, database buffers, histograms and the selected application read before every series.
  for (let count = 0; count < 300; count++) await api.getThread({ threadId: seed.thread });
  await Bun.sleep(5000);

  for (const phase of selectedPhases()) {
    assertRunning();

    if (phase === "slow_reader" && forensicCheckpoint()) {
      await active.run("begin", phase);
      await active.run("heap", "before_watches");
    }

    const bffCpu = process.cpuUsage();
    const bffStarted = performance.now();

    const {
      latencies,
      measurement: { before, finishContention },
      ...workload
    } = await diagnosticsLoad(
      api,
      seed.thread,
      phase,
      phase === "idle"
        ? idleMs
        : phase === "slow_reader" && process.env["CANOPY_BENCH_FORENSIC_PHASE"] === "write_failure"
          ? 15_000
          : loadMs,
      () => worker!.run("reconnect"),
      () => active!.run("sample"),
      () => beginPhase(database, phase, api, seed.thread),
      host ? AbortSignal.any([host.signal, shutdown.signal]) : shutdown.signal,
    );

    const contention = await finishContention?.();
    checkpoint(database);

    const after = await active.run("end");
    const workerStats = await worker.run("end");
    latencies.sort((a, b) => a - b);
    const hours = after.elapsedMs / 3_600_000;
    console.info(
      JSON.stringify({
        series: index + 1,
        attempt,
        on: env.CANOPY_BENCH_DIAGNOSTICS === "1",
        slotOn: on,
        phase,
        contention,
        ...after,
        ...(["4", "5"].includes(process.env["CANOPY_BENCH_STAGE"] ?? "") && {
          driverBff: {
            ...process.memoryUsage(),
            heap: process.memoryUsage().heapUsed,
            cpuPercent:
              (process.cpuUsage(bffCpu).user + process.cpuUsage(bffCpu).system) / (performance.now() - bffStarted) / 10,
          },
        }),
        worker: { ...workerStats, cpuPercent: workerStats.cpuMicros / workerStats.elapsedMs / 10 },
        cpuPercent: after.cpuMicros / after.elapsedMs / 10,
        persistedBytesPerHour: (after.rollupBytes - before.rollupBytes) / hours,
        rpcP95Ms: latencies[Math.max(0, Math.ceil(latencies.length * 0.95) - 1)] ?? null,
        calls: latencies.length,
        ...workload,
      }),
    );
    assertRunning();

    await forensicHeap(phase);
  }

  await resourceHeap("idle_heap_gc", on, index + 1);
  stopClients();

  await worker.close();
  worker = undefined;
  await active.close();
  active = undefined;

  if (process.env["CANOPY_BENCH_RESOURCES"] === "1")
    console.info(JSON.stringify({ phase: "storage", on, resolutions: await diagnosticsStorage(env) }));

  if (process.env["CANOPY_BENCH_HISTORY"] === "1") {
    await sampleRestarts(env, on, index + 1);
  }

  if (on && process.env["CANOPY_BENCH_RESOURCES"] === "1")
    console.info(JSON.stringify({ phase: "write_accounting", ...(await diagnosticsWrites(env)) }));
}

async function sampleRestarts(env: Record<string, string | undefined>, on: boolean, series: number) {
  for (let restart = 0; restart < 3; restart++) {
    active = await diagnosticsProcess(env);
    await waitForRestore(benchmarkApi());
    console.info(
      JSON.stringify({
        phase: "restart",
        series,
        attempt,
        on,
        restart,
        ...(await active.run(process.env["CANOPY_BENCH_RESOURCES"] === "1" ? "gc" : "sample")),
      }),
    );
    await active.close();
    active = undefined;
  }
}

async function beginPhase(
  database: string,
  phase: DiagnosticsPhase,
  api: ReturnType<typeof benchmarkApi>,
  thread: string,
) {
  checkpoint(database);
  const before = await active!.run("begin", phase);

  if (phase === "slow_reader" && forensicCheckpoint()) await active!.run("heap", "watches_open");

  if (phase === "governor") {
    await forensicCheckpoint()?.("before_governor");
    await active!.run("governor");
  }

  await worker!.run("begin", phase);
  const finishContention = diagnosticsContention(database, phase, api, thread, forensicCheckpoint());

  return { before, finishContention };
}

function forensicCheckpoint() {
  return process.env["CANOPY_BENCH_FORENSICS_DIR"] && process.env["CANOPY_BENCH_FORENSIC_CHECKPOINTS"] === "1"
    ? async (point: string) => {
        const result = await active!.run("heap", point);

        if (point === "before_lock" && process.env["CANOPY_BENCH_RETENTION_PROBE"] === "1")
          await active!.run("failure_probe");

        return result;
      }
    : undefined;
}

async function forensicHeap(phase: string) {
  if (!process.env["CANOPY_BENCH_FORENSICS_DIR"]) return;

  if (process.env["CANOPY_BENCH_FORENSIC_CHECKPOINTS"] === "1" && phase !== "slow_reader" && phase !== "governor")
    return;
  await active?.run("heap");
}

const directory = await mkdtemp(join(tmpdir(), "canopy-diagnostics-"));

try {
  console.info(
    JSON.stringify({ revision: (await command(["git", "rev-parse", "HEAD"])).trim(), idleMs, loadMs, series }),
  );

  if (process.env["CANOPY_BENCH_MEMBER"]) {
    const index = Number(process.env["CANOPY_BENCH_PAIR"]) - 1;
    attempt = Number(process.env["CANOPY_BENCH_ATTEMPT"]);
    host = await monitorHost(index + 1, attempt);
    let completed = false;

    try {
      await Bun.sleep(30_000);
      await run(process.env["CANOPY_BENCH_MEMBER"] === "B", index);
      completed = true;
    } catch (error) {
      if (!host.signal.aborted) throw error;
    } finally {
      await closeProcesses();
      await host.stop(completed);
      host = undefined;
    }
  } else if (process.env["CANOPY_BENCH_SMOKE"] === "1" || process.env["CANOPY_BENCH_RESOURCES"] === "1") {
    console.info(
      JSON.stringify({
        phase: process.env["CANOPY_BENCH_RESOURCES"] === "1" ? "resources_only" : "smoke_only",
        acceptance: false,
      }),
    );
    attempt = 1;
    await run(false, 0);
    await run(true, 0);
  } else
    for (let index = 0; index < series; index++) {
      let accepted = false;

      for (attempt = 1; attempt <= 3; attempt++) {
        await waitForSystemJobs(shutdown.signal);
        host = await monitorHost(index + 1, attempt);
        let completed = false;

        try {
          await Bun.sleep(30_000);
          assertRunning();

          for (const on of process.env["CANOPY_BENCH_CHURN"] === "1"
            ? [true]
            : index % 2
              ? [true, false]
              : [false, true])
            await run(on, index);
          completed = true;
        } catch (error) {
          if (!host.signal.aborted) throw error;
          console.info(JSON.stringify({ phase: "discarded", pair: index + 1, attempt, reason: "host noise" }));
        } finally {
          try {
            await closeProcesses();
          } finally {
            accepted = await host.stop(completed);
            host = undefined;
          }
        }

        if (accepted) break;
      }

      if (!accepted) throw new Error("Three host-noise rejections: a quiet measurement window is unavailable");
    }
} finally {
  try {
    await closeProcesses();
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}
