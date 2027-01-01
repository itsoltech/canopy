import { spawn } from "node:child_process";
import { agentCursor } from "@canopy/domain/design/agent-cursor";
import { governNodeSpawn } from "@canopy/process-governor";
import glyph from "./desktop-pointer-glyph.jxa.txt" with { type: "text" };
import renderer from "./desktop-pointer-macos.jxa.txt" with { type: "text" };
import type { DesktopPointerAction } from "./desktop-pointer-types.ts";
import type { WindowIdentity } from "./desktop-window.ts";

const script = renderer + "\n" + glyph;
const idleMs = 6_000;

/** One panel for the lifetime of a verified window. Only cursor data and renewals cross the private pipe. */
export function showMacDesktopPointer(
  identity: WindowIdentity,
  cursor?: DesktopPointerAction,
  diagnostics: "ignore" | "inherit" = "ignore",
) {
  const { id: windowId, pid, process_instance: processInstance } = identity;

  if (
    process.platform !== "darwin" ||
    !/^w-[1-9]\d{0,9}$/.test(windowId) ||
    !/^macos-proc-v1:\d+:\d+$/.test(processInstance)
  )
    return;

  const initial = JSON.stringify({
    windowId,
    pid,
    processInstance,
    glyph: agentCursor,
    cursor,
    idleMs,
    diagnostics: diagnostics === "inherit",
  });

  // Like other interactive processes, a renderer can outlive many calls. Leave short utility slots for Preview.
  const child = governNodeSpawn("harness", () =>
    spawn("/usr/bin/osascript", ["-l", "JavaScript", "-e", script, initial], {
      stdio: ["pipe", diagnostics, diagnostics],
    }),
  );

  const started = Date.now();

  const trace = (step: string) => {
    if (diagnostics === "inherit") process.stderr.write(`Window indicator (${Date.now() - started} ms) ${step}\n`);
  };

  if (diagnostics === "inherit") {
    child.once("spawn", () => trace("spawned"));
    child.once("close", (code, signal) => trace(`closed with ${signal ?? code}`));
    child.once("error", (error) => trace(error.name));
    child.stdin.once("error", (error) => trace(`input error ${error.name}`));
    child.stdin.once("finish", () => trace("finished writing"));
  }

  const close = () => {
    if (child.pid && child.exitCode === null && child.signalCode === null && !child.killed) {
      trace("stopping renderer");
      child.kill("SIGKILL");
    }
  };

  const idle = setTimeout(close, idleMs);
  idle.unref();

  const closed = new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(idle);
      resolve();
    };

    child.once("error", done);
    child.once("close", done);
    child.stdin.on("error", close);
  });

  // A read keeps the window marked without replaying the last click. Hiding the cursor isn't activity.
  const update = (next?: DesktopPointerAction | null) => {
    if (child.killed || !child.stdin.writable) return;

    try {
      if (next !== null) idle.refresh();

      if (!child.stdin.write(JSON.stringify({ cursor: next }) + "\n")) close();
    } catch {
      // WindowServer can withdraw the target between the activity check and the write.
      close();
    }
  };

  return { update, close, closed };
}
