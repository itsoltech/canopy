import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { databaseMetric, measureKey, type DatabaseFamily } from "@canopy/domain/diagnostics";
import { tempDir } from "@canopy/testing";
import { startSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { writeWorkerHistory, resumeWorkerHistory } from "./support/worker-durability.ts";

const directory = tempDir("canopy-sqlite-worker-restart-");

test("a real worker enrolls on SQLite, receives its turn, acknowledges the journal and resumes after gateway restart", async () => {
  const key = randomBytes(32),
    file = join(directory, "gateway.sqlite");

  const source = await startSqliteTestGateway(file, key, { diagnostics: true });
  source.core.diagnostics.resources.start();
  let state: Awaited<ReturnType<typeof writeWorkerHistory>>;

  try {
    state = await writeWorkerHistory(source, directory);
    const collector = source.core.diagnostics.collector;
    collector.flushDatabase();

    const transactions = (family: DatabaseFamily) => {
      const key = measureKey(databaseMetric(family, "transaction"));

      return collector.minutes.slots.reduce((sum, slot) => sum + (slot?.measures?.get(key)?.events ?? 0n), 0n);
    };

    expect(transactions("ingest.events")).toBeGreaterThan(0n);
    expect(transactions("bots.harness")).toBe(0n);
  } finally {
    await source.close();
  }

  const reopened = await startSqliteTestGateway(file, key, { diagnostics: true });

  try {
    await resumeWorkerHistory(reopened, directory, state);
  } finally {
    await reopened.close();
  }
}, 30000);
