import type { JsonObject } from "@canopy/domain";

// These run inside the Codex workload, with the same process containment as its real commands.
const childScript = `
  import { writeFileSync } from "node:fs";

  const behavior = process.argv.at(-1);

  process.on("exit", (code) => writeFileSync(behavior + ".exit", String(code)));
  process.on("SIGTERM", () => {
    writeFileSync(behavior + ".term", "SIGTERM");
    if (behavior === "term-aware") process.exit(0);
  });

  // Bound the lifetime even when a test fails before it can shut the worker down.
  setTimeout(() => process.exit(70), 15_000);
  process.stdout.write("ready");
`;

async function spawnReadyJob(cwd: string, behavior: string) {
  const child = Bun.spawn([process.execPath, "-e", childScript, behavior], { cwd, stdout: "pipe" });
  const ready = child.stdout.getReader();

  try {
    const { value } = await ready.read();

    if (!value) throw new Error(`Codex fixture job ${behavior} exited before installing its TERM handler`);

    return child;
  } finally {
    await ready.cancel();
  }
}

export async function startUpdateBackgroundJobs(
  threadId: string,
  turnId: string,
  cwd: string,
  notify: (method: string, params: JsonObject) => void,
) {
  const jobs = await Promise.all(
    ["term-aware", "term-ignoring"].map(async (behavior) => ({ behavior, child: await spawnReadyJob(cwd, behavior) })),
  );

  for (const { behavior, child } of jobs) {
    const item = {
      type: "commandExecution",
      id: `${behavior}-${turnId}`,
      command: behavior,
      cwd,
      processId: String(child.pid),
      source: "unifiedExecStartup",
      status: "inProgress",
      commandActions: [],
      aggregatedOutput: "",
      exitCode: null,
      durationMs: null,
    };

    notify("item/started", { threadId, turnId, item });
    void child.exited.then((exitCode) => {
      const status = exitCode === 0 ? "completed" : "failed";
      notify("item/completed", { threadId, turnId, item: { ...item, status, exitCode } });
    });
  }

  notify("turn/completed", { threadId, turn: { id: turnId, status: "completed", items: [], error: null } });
}
