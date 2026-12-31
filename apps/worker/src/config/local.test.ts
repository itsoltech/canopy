import { expect, test } from "bun:test";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@canopy/testing";
import { Result } from "effect";
import { loadLocalConfig } from "@canopy/domain/worker-local-config";

const VALID = {
  gateway_url: "https://agents.example.com",
  worker_id: "0196f0c1-0000-7000-8000-000000000001",
  credential: "c".repeat(32),
};

const dir = tempDir("canopy-local-config-");

test.skipIf(process.platform === "win32")("refuses a credential file readable by other users", async () => {
  const path = join(dir, "worker.json");
  writeFileSync(path, JSON.stringify(VALID));
  chmodSync(path, 0o644);
  const open = await loadLocalConfig(path, process.platform);
  expect(Result.isFailure(open) && open.failure).toContain("chmod 600");
  chmodSync(path, 0o600);
  expect(Result.isSuccess(await loadLocalConfig(path, process.platform))).toBe(true);
  expect(Result.isFailure(await loadLocalConfig(join(dir, "missing.json"), process.platform))).toBe(true);
});
