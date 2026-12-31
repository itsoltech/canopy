import { Database } from "bun:sqlite";
import type { Client } from "@connectrpc/connect";
import { ui } from "@canopy/contracts";

/** Hold the SQLite writer for less than the gateway's busy retry window. WAL readers can continue. */
async function contend(database: string, api: Client<typeof ui.GatewayService>, thread: string) {
  const count = Number(process.env["CANOPY_BENCH_BLOCKED_UPDATES"] ?? 8);

  if (!Number.isInteger(count) || count < 1 || count > 9) throw new Error("Choose 1–9 concurrent writes");

  using db = new Database(database, { readwrite: true });
  db.exec("PRAGMA busy_timeout=5000; BEGIN IMMEDIATE");

  const updates = Promise.allSettled(
    Array.from({ length: count }, (_, index) =>
      api.updateThread({ threadId: thread, title: `Writer contender ${index}` }),
    ),
  );

  await Bun.sleep(1000);
  db.exec("ROLLBACK");
  const results = await updates;

  if (results.some((result) => result.status === "rejected")) throw new Error("A contending writer failed");

  return { lockSeconds: 1, concurrentUpdates: count };
}

/** Fail only diagnostics writes on the disposable database, leaving other application writes available. */
async function failPersistence(
  database: string,
  api: Client<typeof ui.GatewayService>,
  evidence?: (point: string) => Promise<object>,
) {
  const status = () =>
    process.env["CANOPY_BENCH_SOURCE_ROOT"]
      ? Promise.resolve({ persistenceStatus: "not_available_on_dev", pendingMinutes: 0 })
      : api.getComputerDiagnostics({ limit: 1 });

  await evidence?.("before_lock");
  using db = new Database(database, { readwrite: true });
  db.exec("PRAGMA busy_timeout=5000");

  if (!process.env["CANOPY_BENCH_SOURCE_ROOT"])
    db.exec(`CREATE TRIGGER bench_fail_write BEFORE INSERT ON diagnostics_state
      BEGIN SELECT RAISE(ABORT, 'diagnostics persistence unavailable'); END;
      CREATE TRIGGER bench_fail_update BEFORE UPDATE ON diagnostics_state
      BEGIN SELECT RAISE(ABORT, 'diagnostics persistence unavailable'); END`);

  const lockAcquiredAtMs = Date.now();
  let interrupted;

  try {
    await Bun.sleep(65_000);
    interrupted = await status();
    await evidence?.("lock_end");
    await Bun.sleep(Math.max(0, lockAcquiredAtMs + 70_000 - Date.now()));
  } finally {
    db.exec("DROP TRIGGER IF EXISTS bench_fail_write; DROP TRIGGER IF EXISTS bench_fail_update");
  }

  const lockReleasedAtMs = Date.now();

  if (evidence) {
    await Bun.sleep(20_000);
    await evidence("released_twenty_seconds");
  }

  return { lockAcquiredAtMs, lockReleasedAtMs, duringPersistenceStatus: interrupted.persistenceStatus, status };
}

export function diagnosticsContention(
  database: string,
  phase: string,
  api: Client<typeof ui.GatewayService>,
  thread: string,
  evidence?: (point: string) => Promise<object>,
) {
  if (phase === "pool_contention") {
    const updates = contend(database, api, thread);
    void updates.catch(() => {});

    return () => updates;
  }

  if (phase !== "write_failure") return;

  const pending = failPersistence(database, api, evidence);
  void pending.catch(() => {});

  return async () => {
    const { lockAcquiredAtMs, lockReleasedAtMs, duringPersistenceStatus, status } = await pending;
    const recovered = await status();

    return {
      failureMs: lockReleasedAtMs - lockAcquiredAtMs,
      forensic: evidence ? { lockAcquiredAtMs, lockReleasedAtMs } : undefined,
      duringPersistenceStatus,
      recoveredPersistenceStatus: recovered.persistenceStatus,
      pendingMinutes: recovered.pendingMinutes,
    };
  };
}
