import { basename, isAbsolute, join } from "node:path";
import type { AcpOptions } from "@canopy/acp";
import { PermissionMode } from "@canopy/contracts";
import { instructionDirectory } from "../../agent-environment/files.ts";
import { acpSessionRoot } from "../../config/homes.ts";
import { safeAcpPath, validAcpExecutable } from "../../cli-tools/acp-executable.ts";
import type { ResolvedProfile } from "../profiles.ts";
import type { AcpThreadOptions } from "./thread-types.ts";
import { copilotAsk, fxAsk, openCodeAsk } from "./cli-permissions.ts";

// A configurable program receives OS and device-login locations. Provider credentials and
// agent-specific startup overrides must come from the selected instance.
const osVariable =
  /^(?:home|userprofile|homedrive|homepath|appdata|localappdata|programdata|programfiles(?:\(x86\))?|systemroot|windir|comspec|pathext|shell|user|username|logname|lang|lc_\w+|tz|tmpdir|tmp|temp|xdg_(?:config|cache|data|state)_home|xdg_runtime_dir|dbus_session_bus_address)$/i;

function launchEnv(profile: ResolvedProfile): NodeJS.ProcessEnv {
  const windows = process.platform === "win32";

  const entries = [
    ...Object.entries(process.env).filter(([key]) => osVariable.test(key)),
    ...Object.entries(profile.env),
  ];

  const env: NodeJS.ProcessEnv = Object.fromEntries(
    entries.map(([key, value]) => [windows ? key.toUpperCase() : key, value]),
  );

  env["PATH"] = safeAcpPath(process.env["PATH"]);

  if (windows) {
    const interpreter = process.env["ComSpec"] || join(process.env["SystemRoot"] || "", "System32", "cmd.exe");

    if (!isAbsolute(interpreter) || !validAcpExecutable(interpreter))
      throw new Error("Windows must provide an absolute system command interpreter for ACP agents.");
    env["COMSPEC"] = interpreter;
    env["NODEFAULTCURRENTDIRECTORYINEXEPATH"] = "1";
  }

  return env;
}

export function configuredLaunch(
  options: AcpThreadOptions,
  profile: ResolvedProfile,
  cwd: string,
  mode: PermissionMode,
  threadId?: string,
): AcpOptions {
  if (profile.kind !== "native" || !options.linkDeviceLogin)
    throw new Error("An ACP agent requires a native instance with device login enabled.");

  if (mode !== PermissionMode.ASK && mode !== PermissionMode.FULL_ACCESS)
    throw new Error("ACP agents support Ask first and Full access.");
  const executable = options.executable || profile.runtime.executablePath || "";

  if (!isAbsolute(executable) || !validAcpExecutable(executable))
    throw new Error("The worker could not resolve the ACP executable.");
  const args = profile.runtime.launchArgs ?? [];
  const env = launchEnv(profile);

  const program = basename(executable)
    .replace(/\.(?:exe|cmd|bat)$/i, "")
    .toLowerCase();

  if (program === "opencode" && args.includes("acp")) {
    const segment = /^[a-z0-9][a-z0-9_-]{0,159}$/i;

    if (threadId !== undefined && !segment.test(threadId)) throw new Error("Invalid ACP thread ID.");
    // OpenCode keeps persistent project-wide tool approvals in the same database as conversations.
    const dir = threadId ? join(acpSessionRoot(options.dataDir, profile.id), threadId) : cwd;
    instructionDirectory(dir, true);
    env["OPENCODE_DB"] = join(dir, "opencode.db");

    if (mode === PermissionMode.ASK) env["OPENCODE_CONFIG_CONTENT"] = openCodeAsk(env["OPENCODE_CONFIG_CONTENT"]);
  }

  // A catalog probe never sends a prompt. A Full access instance can list models with its configured argv.
  if (program === "copilot" && mode === PermissionMode.ASK) copilotAsk(env, threadId === undefined ? [] : args);

  return {
    agentName: profile.displayName || profile.id,
    executable,
    args:
      program === "fx" && args[0] === "acp" && mode === PermissionMode.ASK && threadId !== undefined
        ? fxAsk(args)
        : args,
    cwd,
    env,
    preferV2: true,
    secrets: Object.values(profile.env),
  };
}
