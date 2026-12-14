import { expect, test } from "bun:test";
import { join } from "node:path";

test.skipIf(process.platform !== "linux")(
  "external pool adapters isolate Tailscale credentials across enrollment and resume",
  () => {
    const script = join(import.meta.dir, "support", "worker-pool-adapters.py");
    const result = Bun.spawnSync(["python3", "-I", "-B", script]);

    expect(result.exitCode, result.stderr.toString()).toBe(0);
  },
);
