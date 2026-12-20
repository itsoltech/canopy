import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, join, resolve, sep } from "node:path";
import { z } from "zod";
import { AgentTool } from "@canopy/contracts";
import { searchDirectories, withNodeOnPath } from "../cli-tools/locations.ts";
import { installEnv } from "../cli-tools/installer.ts";
import { readHead } from "../cli-tools/managers.ts";
import { agentToolSpec, type AgentToolSpec } from "./specs.ts";

export type ToolEnv = Readonly<Record<string, string | undefined>>;

export type Which = (name: string) => string | null;

export function managedPrefix(dataDir: string, spec: AgentToolSpec): string {
  return join(dataDir, "agent-tools", spec.executable, spec.version);
}

export const executableFile = (path: string, platform: NodeJS.Platform): boolean => {
  try {
    const stat = statSync(path);

    return stat.isFile() && (platform === "win32" || (stat.mode & 0o111) !== 0);
  } catch {
    return false;
  }
};

export function executablePaths(name: string, env: ToolEnv, platform: NodeJS.Platform, which?: Which): string[] {
  if (which) {
    const path = which(name);

    return path ? [path] : [];
  }

  const home = env["HOME"] || env["USERPROFILE"] || homedir();
  const names = platform === "win32" ? [`${name}.exe`, `${name}.cmd`, name] : [name];

  return searchDirectories({ platform, home, env }, name).flatMap((dir) =>
    names.flatMap((file) => {
      const path = join(dir, file);

      return executableFile(path, platform) ? [path] : [];
    }),
  );
}

/** npm's .cmd launchers cannot be passed to spawn without a shell. Resolve their package's bin entry instead. */
export function resolveLauncher(path: string, name: string): string {
  if (extname(path).toLowerCase() !== ".cmd") return path;
  const root = join(dirname(path), "node_modules", name);

  const manifest = z.object({
    bin: z.union([z.string().transform((entry) => ({ [name]: entry })), z.record(z.string(), z.string())]),
  });

  try {
    const bin = manifest.parse(JSON.parse(readFileSync(join(root, "package.json"), "utf8"))).bin;
    const entry = bin[name];
    const target = entry ? resolve(root, entry) : "";

    if (!target.startsWith(`${resolve(root)}${sep}`) || !existsSync(target)) return "";

    if (name === "agent-desktop") return windowsDesktopExecutable(root) ?? target;

    return (name === "agent-browser" && windowsBrowserExecutable(root)) || target;
  } catch {
    return "";
  }
}

// Both managed and PATH installations otherwise keep the npm launcher alive alongside the MCP child.
function windowsDesktopExecutable(root: string): string | undefined {
  const native = join(root, "bin", `agent-desktop-win32-${process.arch}.exe`);

  return executableFile(native, "win32") ? native : undefined;
}

function windowsBrowserExecutable(root: string): string | undefined {
  const bin = join(root, "bin");
  const distribution = join("@agent-browser", "cli-win32-x64-msvc", "bin", "agent-browser.exe");

  const candidates = [
    ...(process.arch === "arm64" ? [join(bin, "agent-browser-win32-arm64.exe")] : []),
    join(bin, "agent-browser-win32-x64.exe"),
    join(root, "node_modules", distribution),
    join(dirname(root), distribution),
  ];

  // Keep the MCP stdio pipes on the native child. The npm launcher otherwise spawns a second process.
  return candidates.find((candidate) => executableFile(candidate, "win32"));
}

export function managedToolPath(dataDir: string, spec: AgentToolSpec, platform: NodeJS.Platform): string {
  const path = managedExecutable(managedPrefix(dataDir, spec), spec, platform);

  return existsSync(path) ? resolveLauncher(path, spec.executable) : "";
}

export function toolCandidates(
  spec: AgentToolSpec,
  env: ToolEnv,
  platform: NodeJS.Platform,
  dataDir?: string,
  which?: Which,
) {
  const managed = dataDir && managedToolPath(dataDir, spec, platform);
  const paths = new Set<string>();

  if (managed) paths.add(managed);

  // A managed update never authorizes a different version on PATH.
  if (spec.version === agentToolSpec(spec.tool).version) {
    for (const path of executablePaths(spec.executable, env, platform, which)) {
      const resolved = resolveLauncher(path, spec.executable);

      if (resolved) paths.add(resolved);
    }
  }

  return [...paths].map((path) => ({ path, managed: path === managed }));
}

function managedExecutable(prefix: string, spec: AgentToolSpec, platform: NodeJS.Platform): string {
  if (platform !== "win32") return join(prefix, "bin", spec.executable);

  if (spec.tool === AgentTool.DESKTOP) {
    const native = windowsDesktopExecutable(join(prefix, "node_modules", spec.packageName));

    if (native) return native;
  }

  return join(prefix, `${spec.executable}.cmd`);
}

export function toolEnvironment(source: ToolEnv, platform: NodeJS.Platform = process.platform) {
  const env: NodeJS.ProcessEnv = installEnv(source).env;

  // This is the graphical session's cookie-file path; X11 clients need it to reach the user's display.
  if (source["XAUTHORITY"]) env["XAUTHORITY"] = source["XAUTHORITY"];
  const home = env["HOME"] || env["USERPROFILE"] || homedir();
  const path = withNodeOnPath({ env, platform, home });

  return { ...env, ...(path && { PATH: path }) };
}

export function toolArgv(
  path: string,
  args: readonly string[],
  env: ToolEnv,
  platform: NodeJS.Platform = process.platform,
): string[] {
  const extension = extname(path).toLowerCase();

  // Some npm bin entries, including Agent Desktop, are Node scripts with no extension.
  const nodeShebang =
    platform === "win32" &&
    !extension &&
    /^#!\/usr\/bin\/env[ \t]+node\r?$/.test(readHead(path)?.split("\n", 1)[0] ?? "");

  if (!nodeShebang && ![".js", ".mjs", ".cjs"].includes(extension)) return [path, ...args];
  const node = executablePaths("node", env, platform)[0];

  if (!node) throw new Error("Node.js is required to run this automation tool");

  return [node, path, ...args];
}
