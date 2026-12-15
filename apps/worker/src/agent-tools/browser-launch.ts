import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { executableFile, type ToolEnv } from "./paths.ts";
import type { AgentToolProbe } from "./probe.ts";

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

interface BrowserMode {
  mode: "headless" | "virtual" | "window";
  executable: string | undefined;
}

function browserLaunch(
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

/** Apply only to the private environment of a browser process, never to the worker or Agent Desktop. */
export function configureBrowser(env: NodeJS.ProcessEnv, launch: BrowserLaunch) {
  if (launch.executable) env["AGENT_BROWSER_EXECUTABLE_PATH"] = launch.executable;
  env["AGENT_BROWSER_HEADED"] = launch.mode === "headless" ? "0" : "1";

  // agent-browser otherwise exempts headed sessions from its one-hour idle cleanup.
  if (launch.mode !== "headless") env["AGENT_BROWSER_IDLE_TIMEOUT_MS"] ??= "3600000";

  if (launch.mode !== "virtual") return;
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

export function browserFlags(env: ToolEnv): string[] {
  return ["--headed", String(env["AGENT_BROWSER_HEADED"] === "1")];
}

export interface BrowserLaunch extends BrowserMode {
  activate(): void;
  release(): void;
}

/** A launch change discards open tabs. Pin only on active use, never while listing tools or waiting in Preview. */
export class BrowserLaunches {
  readonly #threads = new Map<string, BrowserLaunch>();

  constructor(private readonly probe: () => AgentToolProbe) {}

  resolve(session: string, executable?: string, showWindow?: boolean) {
    const current = this.#threads.get(session);

    if (current) return current;

    const probe = this.probe();
    const options = browserLaunch(probe.env ?? process.env, probe.platform ?? process.platform, executable, showWindow);

    const launch: BrowserLaunch = {
      ...options,
      activate: () => {
        if (!session) return;
        const active = this.#threads.get(session);

        if (active && (active.mode !== options.mode || active.executable !== options.executable))
          throw new Error("The browser session changed. Reopen Preview or start a new turn to reconnect.");

        this.#threads.set(session, launch);
      },
      release: () => this.release(session),
    };

    return launch;
  }

  release(session: string) {
    this.#threads.delete(session);
  }
}
