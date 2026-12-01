import { test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { tempDir } from "@canopy/testing";
import { startSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { writeWorkerHistory, resumeWorkerHistory } from "./support/worker-durability.ts";

const directory = tempDir("canopy-sqlite-worker-restart-");

test("a real worker enrolls on SQLite, receives its turn, acknowledges the journal and resumes after gateway restart", async () => {
  const key = randomBytes(32),
    file = join(directory, "gateway.sqlite");

  const source = await startSqliteTestGateway(file, key, { diagnostics: true });
  const state = await writeWorkerHistory(source, directory).finally(() => source.close());
  const reopened = await startSqliteTestGateway(file, key, { diagnostics: true });

  try {
    await resumeWorkerHistory(reopened, directory, state);
  } finally {
    await reopened.close();
  }
}, 30000);
