import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { seedClient } from "./seed-client.ts";
import { clientWorker } from "./client-worker.ts";
import { seedDiagnostics } from "./seed-diagnostics.ts";

/** Private disposable gateway/BFF for renderer profiling; never reads a developer's stack config. */
const root = resolve(import.meta.dir, "../..");
const temp = process.env["TMPDIR"];

if (!temp || temp === "/tmp" || !temp.startsWith("/"))
  throw new Error("Set TMPDIR to a private, disk-backed absolute directory before starting the benchmark");

await mkdir(temp, { recursive: true });

const forbidden = new Set([17443, 5180, 8444, 17444, 17445, 3000, 7443, 7432, 4443, 7444, 5291, 8081]);

const port = (name: string, fallback: number) => {
  const value = Number(process.env[name] ?? fallback);

  if (!Number.isInteger(value) || value < 1024 || value > 65535 || forbidden.has(value))
    throw new Error(`Choose an unused non-reserved port for ${name}`);

  return value;
};

const webPort = port("CANOPY_BENCH_WEB_PORT", 15437);
const gatewayPort = port("CANOPY_BENCH_GATEWAY_PORT", 15438);
const production = process.env["CANOPY_BENCH_PRODUCTION"] === "1";
const diagnostics = process.env["CANOPY_BENCH_DIAGNOSTICS_PREVIEW"] === "1";
const emptyDiagnostics = process.env["CANOPY_BENCH_DIAGNOSTICS_EMPTY"] === "1";

if (webPort === gatewayPort) throw new Error("Benchmark ports must differ");

const directory = await mkdtemp(resolve(temp, "canopy-client-bench-"));
const sqlitePath = resolve(directory, "gateway.sqlite");
const token = randomBytes(32).toString("hex");
const children: ReturnType<typeof Bun.spawn>[] = [];
let stopping = false;
let stopWorker: (() => Promise<void>) | undefined;

async function stop() {
  if (stopping) return;
  stopping = true;
  await stopWorker?.();

  for (const child of children.toReversed()) child.kill("SIGTERM");
  await Promise.all(children.map((child) => child.exited));

  await rm(directory, { recursive: true, force: true });
}

for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => void stop().then(() => process.exit(0)));

try {
  await bootstrapSqlite({ sqlitePath });

  const gatewayEnv = {
    ...process.env,
    CANOPY_SQLITE_PATH: sqlitePath,
    CANOPY_SECRETS_KEY: randomBytes(32).toString("base64"),
    CANOPY_UI_SERVICE_TOKEN: token,
    CANOPY_HOST: "127.0.0.1",
    CANOPY_GATEWAY_ROLE: diagnostics ? "desktop" : "server",
    CANOPY_PORT: String(gatewayPort),
    CANOPY_NETWORK_PORT: undefined,
    CANOPY_DEV_USER_EMAIL: "dev@localhost",
  };

  const seeded = process.env["CANOPY_BENCH_SEED"] === "0" ? undefined : await seedClient(gatewayEnv);

  if (diagnostics && !emptyDiagnostics) await seedDiagnostics(gatewayEnv);

  children.push(
    Bun.spawn(["bun", emptyDiagnostics ? "scripts/bench/diagnostics-entry.ts" : "apps/gateway/src/main.ts"], {
      cwd: root,
      env: gatewayEnv,
      stdout: "inherit",
      stderr: "inherit",
    }),
  );

  if (seeded) stopWorker = await clientWorker(`http://127.0.0.1:${gatewayPort}`, seeded.worker);
  children.push(
    Bun.spawn(
      production ? ["bun", "run", "start"] : ["bun", "run", "dev", "--host", "127.0.0.1", "--port", String(webPort)],
      {
        cwd: resolve(root, "apps/web"),
        env: {
          ...process.env,
          GATEWAY_URL: `http://127.0.0.1:${gatewayPort}`,
          GATEWAY_SERVICE_TOKEN: token,
          HOST: "127.0.0.1",
          PORT: String(webPort),
          ORIGIN: `http://127.0.0.1:${webPort}`,
        },
        stdout: "inherit",
        stderr: "inherit",
      },
    ),
  );

  if (!production) console.info(`Renderer fixture: http://127.0.0.1:${webPort}/dev/long-thread?turns=1000`);

  if (seeded) console.info(`Seeded thread: http://127.0.0.1:${webPort}/threads/${seeded.thread}`);

  if (seeded) console.info(`Short thread: http://127.0.0.1:${webPort}/threads/${seeded.short}`);

  if (seeded) console.info(`Long last turn: http://127.0.0.1:${webPort}/threads/${seeded.tail}`);

  console.info(`Stop this process (${process.pid}) to remove its servers and database.`);
  await Promise.race(children.map((child) => child.exited));
} finally {
  await stop();
}
