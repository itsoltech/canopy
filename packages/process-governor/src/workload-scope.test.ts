import { expect, test } from "bun:test";
import { release } from "node:os";
import {
  killProcessTree,
  startWorkload,
  type BackgroundProcessScope,
  type BackgroundProcessScopeSource,
} from "./index.ts";
import { WorkloadScope } from "./workload-scope.ts";
import type { ProcessInfo, ProcessMonitor } from "./process-monitor.ts";

const childProgram = (kind: "aware" | "ignoring") => `
process.on("SIGTERM", () => {
  console.log("${kind}:term");
  if (${kind === "aware"}) process.exit(0);
});
console.log("${kind}:ready");
setInterval(() => {}, 1_000);
`;

const harnessProgram = `
for (const program of ${JSON.stringify([childProgram("aware"), childProgram("ignoring")])}) {
  Bun.spawn([process.execPath, "-e", program], { stdin: "ignore", stdout: "inherit", stderr: "inherit" });
}
await Bun.stdin.text();
process.exit(0);
`;

const [major = 0, minor = 0] = release().split(".").map(Number);

const supported =
  process.platform === "linux" || (process.platform === "darwin" && (major > 23 || (major === 23 && minor >= 2)));

test.skipIf(!supported)(
  "workload TERM spares the root and force reaches an already reparented survivor",
  async () => {
    let capture: BackgroundProcessScopeSource | undefined;

    const harness = startWorkload(
      [process.execPath, "-e", harnessProgram],
      (argv) => Bun.spawn([...argv], { detached: true, stdin: "pipe", stdout: "pipe", stderr: "inherit" }),
      "process",
      (scope) => (capture = scope),
    );

    const unrelated = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1_000)"], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "inherit",
    });

    const output = harness.stdout.pipeThrough(new TextDecoderStream()).getReader();
    let received = "";
    let scope: BackgroundProcessScope | undefined;

    const waitFor = async (...markers: string[]) => {
      while (!markers.every((marker) => received.includes(marker))) {
        const { done, value } = await output.read();

        if (done) throw new Error(`Harness exited before ${markers.join(", ")}`);
        received += value;
      }
    };

    try {
      await waitFor("aware:ready", "ignoring:ready");
      scope = capture?.();

      if (!scope) throw new Error("Missing scope for the owned harness.");
      await scope.signal("SIGTERM");
      await waitFor("aware:term", "ignoring:term");
      expect(await scope.running()).toBe(true);
      expect(harness.exitCode).toBeNull();
      expect(harness.signalCode).toBeNull();

      // The test deliberately exits the harness after TERM so the survivor stops being its child.
      await harness.stdin.end();
      expect(await harness.exited).toBe(0);
      expect(await scope.running()).toBe(true);
      await scope.signal("SIGKILL");
      expect((await output.read()).done).toBe(true);
      // EOF can precede the kernel marking the last process as stopped.
      const deadline = performance.now() + 5_000;

      while (await scope.running()) {
        if (performance.now() >= deadline) throw new Error("Workload still running after SIGKILL");
        await Bun.sleep(10);
      }

      expect(unrelated.exitCode).toBeNull();
      expect(unrelated.signalCode).toBeNull();
    } finally {
      if (harness.exitCode === null && harness.signalCode === null) await killProcessTree(harness.pid);

      try {
        await scope?.signal("SIGKILL");
      } finally {
        scope?.close();
        unrelated.kill("SIGKILL");
        await Promise.all([harness.exited, unrelated.exited, output.cancel()]);
      }
    }
  },
  10_000,
);

test("force rejects reused descendants and a replacement process group", async () => {
  const rootPid = process.pid + 100;
  const root = { pid: rootPid, parent: process.pid, group: rootPid, birth: 1n };
  const survivor = { pid: rootPid + 1, parent: rootPid, group: root.group, birth: 2n };
  const replaced = { pid: rootPid + 2, parent: rootPid, group: root.group, birth: 3n };
  const processes = new Map([root, survivor, replaced].map((info) => [info.pid, info]));
  const signalled: ProcessInfo[] = [];

  const monitor: ProcessMonitor = {
    pids: () => [...processes.keys()],
    read: (pid) => processes.get(pid),
    pin(info) {
      const current = () => {
        const fresh = processes.get(info.pid);

        return fresh?.birth === info.birth ? fresh : undefined;
      };

      return {
        current,
        signal() {
          const target = current();

          if (target) signalled.push(target);
        },
        close() {},
      };
    },
  };

  const scope = WorkloadScope.capture(monitor, root.pid, monitor.pin(root)!);

  if (!scope) throw new Error("Missing scope for the owned harness.");

  try {
    processes.set(root.pid, { ...root, parent: 999, birth: 10n });
    processes.set(replaced.pid, { ...replaced, birth: 11n });
    processes.set(survivor.pid, { ...survivor, parent: 1 });
    await scope.signal("SIGKILL");
    expect(signalled).toEqual([{ ...survivor, parent: 1 }]);
  } finally {
    scope.close();
  }
});
