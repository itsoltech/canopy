import type { v2 } from "@canopy/codex-protocol";
import { lstatSync } from "node:fs";
import { join, resolve } from "node:path";
import type { CodexAppServerLaunch } from "./launch.ts";

export function projectSecretHookClient(launch: CodexAppServerLaunch): string | undefined {
  if (process.platform !== "win32") return Bun.which("curl", { PATH: launch.env["PATH"] ?? "" }) ?? undefined;

  const root = process.env["SystemRoot"] || process.env["SYSTEMROOT"] || "C:\\Windows";
  const client = join(root, "System32", "curl.exe");

  return lstatSync(client, { throwIfNoEntry: false })?.isFile() ? client : undefined;
}

function literal(text: string): string {
  if (process.platform === "win32") {
    // PowerShell also treats typographic quotes as delimiters. Pass paths as UTF-16 data.
    const data = Buffer.from(text, "utf16le").toString("base64");

    return `([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${data}')))`;
  }

  return `'${text.replaceAll("'", "'\\''")}'`;
}

function sessionFlagsPaths(cwd: string): Iterable<string> {
  if (process.platform !== "win32") return ["/<session-flags>/config.toml"];
  const paths = new Set([resolve("/<session-flags>/config.toml")]);
  const drive = /^([a-zA-Z]):[\\/]/.exec(cwd)?.[1]?.toUpperCase();

  if (drive) paths.add(`${drive}:\\<session-flags>\\config.toml`);

  return paths;
}

/** Trust only the two synchronous hooks supplied in this session's configuration. */
export function projectSecretHooks(client: string, url: string, cwd: string) {
  const invoke = process.platform === "win32" ? "& " : "";
  const body = process.platform === "win32" ? "'@-'" : "@-";
  const command = `${invoke}${literal(client)} -q --noproxy '*' --silent --fail --data-binary ${body} ${literal(url)}`;
  const hook = { async: false, command, timeout: 5, type: "command" };
  const hooks = [{ hooks: [hook] }];
  const state: Record<string, { enabled: boolean; trusted_hash: string }> = {};

  for (const event of ["session_start", "post_tool_use"]) {
    // Codex normalizes the declaration to key-sorted JSON before hashing it.
    const hash = Bun.CryptoHasher.hash("sha256", JSON.stringify({ event_name: event, hooks: [hook] }), "hex");

    for (const path of sessionFlagsPaths(cwd))
      state[`${path}:${event}:0:0`] = { enabled: true, trusted_hash: `sha256:${hash}` };
  }

  // Only the relay supplies session hooks. Other sources still have to pass
  // config/read and hooks/list on every shell call.
  const matches = (
    run: Pick<v2.HookRunSummary, "source" | "sourcePath" | "handlerType" | "executionMode" | "eventName" | "scope">,
  ) =>
    run.source === "sessionFlags" &&
    run.handlerType === "command" &&
    run.executionMode === "sync" &&
    ((run.eventName === "sessionStart" &&
      run.scope === "thread" &&
      Object.hasOwn(state, `${run.sourcePath}:session_start:0:0`)) ||
      (run.eventName === "postToolUse" &&
        run.scope === "turn" &&
        Object.hasOwn(state, `${run.sourcePath}:post_tool_use:0:0`)));

  return { config: { "hooks.SessionStart": hooks, "hooks.PostToolUse": hooks, "hooks.state": state }, matches };
}
