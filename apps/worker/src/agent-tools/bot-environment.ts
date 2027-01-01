import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";
import type { ToolEnv } from "./paths.ts";
import type { AgentToolProbe } from "./probe.ts";

const nativeTimeout = "300000";

function emptyConfig(dataDir: string) {
  const file = resolve(dataDir, "bot-automation-config.json");
  writeFileSync(file + ".tmp", "{}", { mode: 0o600 });
  renameSync(file + ".tmp", file);

  return file;
}

// The CLI allows 103 bytes for the entire Unix socket path. Keep the approved UUID intact.
const fitsSocket = (dir: string) =>
  Buffer.byteLength(join(dir, "browser-00000000-0000-0000-0000-000000000000.sock")) <= 103;

function browserSockets(dataDir: string, source: ToolEnv) {
  const home = source["HOME"] || source["USERPROFILE"] || homedir();
  const preferred = resolve(source["AGENT_BROWSER_SOCKET_DIR"] || join(home, ".agent-browser"), "canopy-bots");
  let dir = preferred;

  if (process.platform !== "win32" && !fitsSocket(preferred)) {
    // Derive the same private directory for operations and post-crash cleanup.
    const tag = createHash("sha256").update(resolve(dataDir)).digest("hex").slice(0, 12);
    const candidates = [source["XDG_RUNTIME_DIR"], source["TMPDIR"], tmpdir(), "/tmp"];
    const short = candidates.flatMap((base) => (base ? [resolve(base, "cb-" + tag)] : [])).find(fitsSocket);

    if (!short) throw new Error("Agent Browser needs a shorter socket path.");
    dir = short;
  }

  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const info = lstatSync(dir);

  if (!info.isDirectory() || (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o077) !== 0)))
    throw new Error("Agent Browser needs a private socket directory.");

  return dir;
}

export function botBrowserProbe(dataDir: string, probe: AgentToolProbe) {
  // Never pick up a personal Chrome profile, CDP session, startup script, launch flags or saved state.
  // Keep the owner's network and action restrictions, and the worker's installed Chrome.
  const source = probe.env ?? process.env;

  const env = Object.fromEntries(
    Object.entries(source).filter(
      ([name]) =>
        !/^AGENT_BROWSER_/i.test(name) ||
        ["AGENT_BROWSER_ALLOWED_DOMAINS", "AGENT_BROWSER_ACTION_POLICY", "AGENT_BROWSER_EXECUTABLE_PATH"].includes(
          name,
        ),
    ),
  );

  env["AGENT_BROWSER_CONFIG"] = emptyConfig(dataDir);
  env["AGENT_BROWSER_IDLE_TIMEOUT_MS"] = nativeTimeout;
  env["AGENT_BROWSER_RESTORE_SAVE"] = "never";
  const sockets = browserSockets(dataDir, source);
  env["AGENT_BROWSER_SOCKET_DIR"] = sockets;

  return { ...probe, env, sockets };
}

export function forgetBotTarget(sockets: string, session: string) {
  // Native close removes the socket but retains its last navigation URL.
  rmSync(join(sockets, session + ".target"), { force: true });
}

function deviceDirectory(dataDir: string, session: string) {
  return resolve(dataDir, "bot-device", session);
}

export function botDeviceEnv(dataDir: string, session: string, source: ToolEnv): ToolEnv {
  const dir = deviceDirectory(dataDir, session);
  mkdirSync(dir, { recursive: true, mode: 0o700 });

  const env = Object.fromEntries(
    Object.entries(source).filter(
      ([name]) =>
        name === "AGENT_DEVICE_DAEMON_POLICY" ||
        !/^AGENT_DEVICE_(?:DAEMON_|REMOTE|PROVIDER|SESSION|CONFIG|STATE_DIR|PLATFORM)/i.test(name),
    ),
  );

  return {
    ...env,
    AGENT_DEVICE_CONFIG: emptyConfig(dataDir),
    AGENT_DEVICE_DAEMON_TRANSPORT: "socket",
    AGENT_DEVICE_STATE_DIR: dir,
    AGENT_DEVICE_SESSION_IDLE_TIMEOUT_MS: nativeTimeout,
    AGENT_DEVICE_DAEMON_IDLE_TIMEOUT_MS: nativeTimeout,
  };
}

// A bare "close" kills the foreground app. Retire only this card's daemon and native claims.
export async function stopBotDevice(
  dataDir: string,
  session: string,
  run: (args: string[]) => Promise<z.infer<ReturnType<typeof z.json>>>,
) {
  const dir = deviceDirectory(dataDir, session);
  const stopped = await run(["daemon", "stop", "--state-dir", dir]);
  z.object({
    cleanupConfidence: z.literal("known"),
    claimsOrphaned: z.array(z.never()),
    claimsUnattributable: z.array(z.never()),
  }).parse(stopped);
  const status = await run(["daemon", "status", "--state-dir", dir]);

  if (!z.object({ state: z.literal("stopped"), stateDir: z.literal(dir) }).safeParse(status).success)
    throw new Error("Could not confirm the bot device daemon stopped.");
  rmSync(dir, { recursive: true, force: true });
}
