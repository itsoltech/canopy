import { expect, test } from "bun:test";
import { join } from "node:path";

for (const [file, description] of [
  ["worker-pool-adapters.py", "external pool adapters isolate Tailscale credentials across enrollment and resume"],
  ["worker-pool-cloud.py", "private cloud VMs retain ownership and identity across retries and restarts"],
  ["worker-pool-hetzner.py", "Hetzner cleanup distinguishes failed allocation from a billable server"],
] as const) {
  test.skipIf(process.platform !== "linux")(description, () => {
    const script = join(import.meta.dir, "support", file);
    const result = Bun.spawnSync(["python3", "-I", "-B", script]);

    expect(result.exitCode, result.stderr.toString()).toBe(0);
  });
}
