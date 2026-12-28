import type { ChildProcess } from "node:child_process";
import { terminateProcessTree } from "@canopy/process-governor";

const GRACE_MS = 5_000;

export function exited(child: ChildProcess): Promise<number | null> {
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => resolve(code));
  });
}

/** Remotion starts its browser in another process group, so let it close that first. */
export async function stopTree(child: ChildProcess, closed: Promise<unknown>): Promise<void> {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;

  if (process.platform !== "win32") {
    child.kill("SIGINT");
    let timer: ReturnType<typeof setTimeout> | undefined;

    const graceful = await Promise.race([
      closed.then(
        () => true,
        () => true,
      ),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), GRACE_MS);
      }),
    ]);

    clearTimeout(timer);

    if (graceful) return;
  }

  await terminateProcessTree(child.pid);
  await closed.catch(() => undefined);
}
