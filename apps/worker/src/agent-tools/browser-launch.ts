import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { MAX_PREVIEW_EDGE } from "../agent-preview/types.ts";
import { executableFile, type ToolEnv } from "./paths.ts";

function chromeLocations(env: ToolEnv, platform: NodeJS.Platform) {
  if (platform === "linux")
    return ["/usr/bin/google-chrome-stable", "/usr/bin/google-chrome", "/opt/google/chrome/chrome"];

  if (platform === "darwin") {
    const bundle = "Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

    return [join("/", bundle), ...(env["HOME"] ? [join(env["HOME"], bundle)] : [])];
  }

  if (platform === "win32")
    return [
      env["ProgramFiles"] ?? env["PROGRAMFILES"],
      env["ProgramFiles(x86)"] ?? env["PROGRAMFILES(X86)"],
      env["LOCALAPPDATA"],
    ].flatMap((base) => (base ? [join(base, "Google", "Chrome", "Application", "chrome.exe")] : []));

  return [];
}

function customRuntime(env: ToolEnv) {
  const home = env["HOME"] || env["USERPROFILE"];

  return Boolean(
    env["AGENT_BROWSER_CONFIG"] ||
    env["AGENT_BROWSER_PROVIDER"] ||
    env["AGENT_BROWSER_CDP"] ||
    env["AGENT_BROWSER_AUTO_CONNECT"] ||
    (env["AGENT_BROWSER_ENGINE"] && env["AGENT_BROWSER_ENGINE"] !== "chrome") ||
    (home && existsSync(join(home, ".agent-browser", "config.json"))),
  );
}

/** Look only in standard install locations. Never resolve a browser relative to the project. */
export function systemChrome(env: ToolEnv, platform: NodeJS.Platform): string | undefined {
  if (env["AGENT_BROWSER_EXECUTABLE_PATH"] || customRuntime(env)) return;

  return chromeLocations(env, platform).find((path) => isAbsolute(path) && executableFile(path, platform));
}

export interface BrowserMode {
  mode: "headless" | "virtual" | "window";
  executable: string | undefined;
}

export function browserLaunch(
  env: ToolEnv,
  platform: NodeJS.Platform,
  executable: string | undefined,
  showWindow = false,
): BrowserMode {
  if (showWindow && (platform !== "linux" || env["DISPLAY"] || env["WAYLAND_DISPLAY"]))
    return { mode: "window", executable };

  // Ozone provides a private screen without an X server. Leave custom runtimes and launch policies alone.
  const virtual =
    platform === "linux" &&
    !env["AGENT_BROWSER_ALLOWED_DOMAINS"] &&
    !customRuntime(env) &&
    !/--(?:headless|ozone-platform|ozone-override-screen-size)\b/.test(env["AGENT_BROWSER_ARGS"] ?? "");

  return { mode: virtual ? "virtual" : "headless", executable };
}

// Every key a launch mode writes. A later mode starts again from the values before the first launch.
export const LAUNCH_KEYS = [
  "AGENT_BROWSER_EXECUTABLE_PATH",
  "AGENT_BROWSER_HEADED",
  "AGENT_BROWSER_STREAM_MAX_WIDTH",
  "AGENT_BROWSER_STREAM_MAX_HEIGHT",
  "AGENT_BROWSER_STREAM_QUALITY",
  "AGENT_BROWSER_IDLE_TIMEOUT_MS",
  "AGENT_BROWSER_ARGS",
  "DISPLAY",
  "WAYLAND_DISPLAY",
  "XAUTHORITY",
] as const;

export type LaunchSnapshot = Map<(typeof LAUNCH_KEYS)[number], string | undefined>;

export function applyLaunch(env: NodeJS.ProcessEnv, { mode, executable }: BrowserMode) {
  if (executable) env["AGENT_BROWSER_EXECUTABLE_PATH"] = executable;
  env["AGENT_BROWSER_HEADED"] = mode === "headless" ? "0" : "1";

  // The daemon reads screencast settings only at launch. Scale at capture without changing the CSS viewport.
  env["AGENT_BROWSER_STREAM_MAX_WIDTH"] ??= String(MAX_PREVIEW_EDGE);
  env["AGENT_BROWSER_STREAM_MAX_HEIGHT"] ??= String(MAX_PREVIEW_EDGE);
  env["AGENT_BROWSER_STREAM_QUALITY"] ??= "70";

  // agent-browser otherwise exempts headed sessions from its one-hour idle cleanup.
  if (mode !== "headless") env["AGENT_BROWSER_IDLE_TIMEOUT_MS"] ??= "3600000";

  if (mode !== "virtual") return;
  delete env["DISPLAY"];
  delete env["WAYLAND_DISPLAY"];
  delete env["XAUTHORITY"];
  const args = env["AGENT_BROWSER_ARGS"];

  env["AGENT_BROWSER_ARGS"] = [
    args,
    "--ozone-platform=headless",
    "--ozone-override-screen-size=1920,1080",
    ...(!args?.includes("--window-size") ? ["--window-size=1440,1000"] : []),
  ]
    .filter(Boolean)
    .join("\n");
}

/** Apply only to the private environment of a browser process, never to the worker or Agent Desktop. */
export function configureBrowser(env: NodeJS.ProcessEnv, launch: BrowserLaunch) {
  launch.configure(env);
}

export function browserFlags(env: ToolEnv): string[] {
  return ["--headed", String(env["AGENT_BROWSER_HEADED"] === "1")];
}

/** What one lock sample says about a window request; absent when the launch cannot change. */
export interface LaunchSample {
  readonly locked: boolean;
  /** This worker pinned the session headless on a locked Mac, and that browser may still run. */
  readonly marked: boolean;
}

export interface BrowserLaunch {
  /** The effective mode. Until the first active use pins it, it follows the session's pin or the Mac lock. */
  readonly mode: BrowserMode["mode"];
  readonly executable: string | undefined;
  /** Sample the lock once for an authorized call. */
  sample(): LaunchSample | undefined;
  /** Fix the choice for that sample. `running` says whether the native session still runs Chrome. */
  choose(sample: LaunchSample | undefined, running: boolean): void;
  /** Bind this environment to the launch: pinning a different mode updates it in place. */
  configure(env: NodeJS.ProcessEnv): void;
  /** Apply the current mode to every bound environment, without pinning it. */
  refresh(): void;
  activate(): void;
  release(): void;
}
