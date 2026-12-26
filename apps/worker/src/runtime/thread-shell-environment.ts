import { realpathSync } from "node:fs";
import { delimiter, isAbsolute } from "node:path";
import { SHELL_VARIABLES } from "../cli-tools/shell-env.ts";
import { isWithin } from "../git/worktrees.ts";

// Start agent commands with device paths and toolchain locations only. A worker can
// also inherit service credentials and interpreter startup hooks from its supervisor.
const keep = new Set([
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "LANG",
  "LANGUAGE",
  "LC_ALL",
  "LC_CTYPE",
  "LC_COLLATE",
  "LC_MESSAGES",
  "LC_TIME",
  "LC_NUMERIC",
  "LC_MONETARY",
  "TZ",
  "TERM",
  "TMPDIR",
  "TMP",
  "TEMP",
  "USERPROFILE",
  "USERNAME",
  "HOMEDRIVE",
  "HOMEPATH",
  "SYSTEMDRIVE",
  "SYSTEMROOT",
  "WINDIR",
  "PROGRAMFILES",
  "PROGRAMFILES(X86)",
  "PROGRAMDATA",
  "APPDATA",
  "LOCALAPPDATA",
  "COMSPEC",
  "PATHEXT",
  "PROCESSOR_ARCHITECTURE",
  "NUMBER_OF_PROCESSORS",
  "PSMODULEPATH",
  "XDG_DATA_HOME",
  "XDG_CONFIG_HOME",
  "XDG_CACHE_HOME",
  "XDG_STATE_HOME",
  "CARGO_HOME",
  "RUSTUP_HOME",
  "GOPATH",
  "GOROOT",
  "JAVA_HOME",
  ...SHELL_VARIABLES,
]);

// PowerShell expands Windows 8.3 names. Use that same spelling for the workspace and PATH checks.
export function shellRealPath(path: string) {
  return process.platform === "win32" ? realpathSync.native(path) : realpathSync(path);
}

export function outsideWorkspace(path: string, cwd: string) {
  if (!isAbsolute(path)) return false;

  try {
    return !isWithin(cwd, shellRealPath(path));
  } catch {
    return false;
  }
}

export function threadShellEnvironment(cwd: string) {
  const env: NodeJS.ProcessEnv = {};

  for (const [name, value] of Object.entries(process.env)) {
    if (!value) continue;
    const key = process.platform === "win32" ? name.toUpperCase() : name;

    if (keep.has(key)) env[name] = value;
  }

  const path = process.env["PATH"] ?? process.env["Path"] ?? "";
  env["PATH"] = path
    .split(delimiter)
    .filter((dir) => outsideWorkspace(dir, cwd))
    .join(delimiter);

  return env;
}
