import { existsSync, mkdirSync, symlinkSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { AgentTool, type ThreadSpec } from "@canopy/contracts";
import { objectOf, str } from "@canopy/domain/json";
import { decodeJsonObject } from "../../../apps/worker/src/providers/json.ts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { automationMcp, type AutomationMcpOptions } from "../../../apps/worker/src/providers/local-automation.ts";
import type { BrowserLaunch } from "../../../apps/worker/src/agent-tools/browser-launch.ts";
import type { LocalAutomationMcp } from "../../../apps/worker/src/agent-tools-mcp/index.ts";
import { AgentTools } from "../../../apps/worker/src/agent-tools/index.ts";
import type { ReportInit } from "../../../apps/worker/src/agent-tools/reports.ts";

export type PageState = "applied" | "pending" | "unknown";

export interface BackgroundBrowserOptions {
  /** A private, empty test directory. The helper keeps every browser home, socket and profile inside it. */
  dir: string;
  threadId: string;
  simulateLock: boolean;
  /** The fixture page: http://127.0.0.1:<port>/<path>, without credentials, query or fragment. */
  url: string;
  callTool: AutomationMcpOptions["callTool"];
  turnId: () => string;
}

export interface BackgroundBrowser {
  /** The worker's Agent Tools report, to publish over the gateway link before the browser is enabled. */
  report: ReportInit;
  connect: (spec: ThreadSpec) => Promise<void>;
  readonly mode: BrowserLaunch["mode"];
  inspect: () => Promise<PageState>;
  apply: () => Promise<void>;
  close: () => Promise<void>;
}

const SERVER = "agent_browser";
const CALL_TIMEOUT_MS = 60_000;
const SAVE = "#save";

type Tool = (typeof TOOLS)[number];

const TOOLS = ["open", "get_url", "get_title", "click"] as const;

const ALLOWED = new Set<string>(TOOLS.map((tool) => `agent_browser_${tool}`));

const TITLES = new Map<string, PageState>([
  ["Applied", "applied"],
  ["Pending", "pending"],
]);

// Keep Chrome's own background services off so the fixture page is the only traffic.
const CHROME_ARGS = [
  "--disable-background-networking",
  "--disable-component-update",
  "--disable-domain-reliability",
  "--disable-sync",
  "--no-first-run",
  "--no-default-browser-check",
  "--use-mock-keychain",
  "--password-store=basic",
];

function fixtureUrl(value: string) {
  const url = new URL(value);

  if (
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1" ||
    !url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname === "/"
  )
    throw new Error("The background browser only opens a loopback fixture page");

  return url.href;
}

function executable(value: string | undefined, label: string) {
  if (value && !isAbsolute(value)) throw new Error(`${label} must be an absolute path`);

  return value;
}

/** The complete environment of the Agent Browser MCP process and its browser. */
type BrowserEnv = {
  HOME: string;
  PATH: string;
  TMPDIR: string;
  AGENT_BROWSER_SOCKET_DIR: string;
  AGENT_BROWSER_ARGS: string;
  AGENT_BROWSER_EXECUTABLE_PATH?: string;
  VOLTA_HOME?: string;
};

/** A fresh home, temp and socket directory: never the calling user's browser profile or configuration. */
function privateEnv(dir: string) {
  const folder = (name: string) => {
    const path = join(dir, name);
    mkdirSync(path, { mode: 0o700 });

    return path;
  };

  const home = folder("h");
  const chrome = executable(process.env["AGENT_BROWSER_EXECUTABLE_PATH"], "AGENT_BROWSER_EXECUTABLE_PATH");
  // Offline doctor discovers a Chrome for Testing distribution under HOME, even with an explicit executable.
  const bundle = executable(process.env["CANOPY_LIVE_CHROME_DIR"], "CANOPY_LIVE_CHROME_DIR");

  if (bundle) {
    if (!/^chrome-[0-9.]+$/.test(basename(bundle))) throw new Error("Expected a Chrome for Testing release directory");
    const cache = join(home, ".agent-browser", "browsers");
    mkdirSync(cache, { mode: 0o700, recursive: true });
    symlinkSync(bundle, join(cache, basename(bundle)), "dir");
  }

  const volta = process.env["VOLTA_HOME"];

  const env: BrowserEnv = {
    HOME: home,
    PATH: process.env["PATH"] ?? "",
    TMPDIR: folder("t"),
    AGENT_BROWSER_SOCKET_DIR: folder("s"),
    AGENT_BROWSER_ARGS: CHROME_ARGS.join("\n"),
  };

  if (chrome) env.AGENT_BROWSER_EXECUTABLE_PATH = chrome;

  if (volta) env.VOLTA_HOME = volta;

  return env;
}

function structured(result: Awaited<ReturnType<Client["callTool"]>>) {
  if (result["isError"] === true || !result["structuredContent"]) throw new Error("Browser action failed");

  return objectOf(objectOf(decodeJsonObject(result["structuredContent"])["response"])["data"]);
}

async function settle(steps: (() => Promise<void>)[]) {
  const failures: Error[] = [];

  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      failures.push(error instanceof Error ? error : new Error("Background browser cleanup step failed"));
    }
  }

  return failures;
}

/**
 * Real worker Agent Tools and local automation bridge for one thread, without a worker process.
 * Opening only probes the pinned CLI; the browser starts with the first inspect().
 */
export async function openBackgroundBrowser(options: BackgroundBrowserOptions): Promise<BackgroundBrowser> {
  if (existsSync("agent-browser.json")) throw new Error("Run the fixture without repository browser settings");

  const url = fixtureUrl(options.url);

  const cli = executable(
    process.env["CANOPY_LIVE_BROWSER"] || Bun.which("agent-browser") || undefined,
    "Agent Browser",
  );

  if (!cli) throw new Error("Set CANOPY_LIVE_BROWSER to the pinned agent-browser executable");
  const env: Record<string, string> = privateEnv(options.dir);
  const dataDir = join(options.dir, "d");
  mkdirSync(dataDir, { mode: 0o700 });

  const manager = new AgentTools({
    dataDir,
    env,
    probe: {
      which: (name) => (name === "agent-browser" ? cli : null),
      ...(options.simulateLock && { platform: "darwin" }),
    },
    ...(options.simulateLock && { macSessionReader: () => "locked" }),
    send: () => {},
    progress: () => {},
  });

  const client = new Client({ name: "Canopy background browser fixture", version: "1" });
  let bridge: LocalAutomationMcp | undefined;
  let launch: BrowserLaunch | undefined;
  let closing: Promise<void> | undefined;

  const close = () =>
    (closing ??= settle([
      () => client.close(),
      async () => {
        await bridge?.close();
      },
      () => manager.closeThread(options.threadId),
      () => manager.close(),
    ]).then((failures) => {
      if (failures.length) throw new AggregateError(failures, "Background browser cleanup failed");
    }));

  try {
    const report = await manager.probe();
    // The offline probe navigates to about:blank. Apply the domain restriction before exposing any tool.
    env["AGENT_BROWSER_ALLOWED_DOMAINS"] = "127.0.0.1";

    const connect = async (spec: ThreadSpec) => {
      if (bridge || spec.threadId !== options.threadId) throw new Error("Invalid browser session");

      bridge = automationMcp(
        {
          automationEnv: env,
          localMcpServers: (tools, thread, defaults) => {
            const servers = manager.localMcpServers(tools, thread, defaults, false);

            if (servers.length !== 1 || servers[0]?.name !== SERVER)
              throw new Error(
                report.tools?.find(({ tool }) => tool === AgentTool.BROWSER)?.detail || "Agent Browser is unavailable",
              );

            launch = servers[0].browserLaunch;

            return servers;
          },
          callTool: (call, signal, admitted) => {
            const request = decodeJsonObject(JSON.parse(call.argumentsJson));

            if (!ALLOWED.has(str(request["name"]))) throw new Error("Not part of the background fixture");

            return options.callTool(call, signal, admitted);
          },
        },
        spec,
        options.turnId,
      );

      const server = bridge?.servers[0];

      if (!server) throw new Error("The automation bridge has no browser endpoint");
      const { url: endpoint, headers } = server;
      await client.connect(new StreamableHTTPClientTransport(new URL(endpoint), { requestInit: { headers } }));
      const names = new Set((await client.listTools()).tools.map((tool) => tool.name));

      if (![...ALLOWED].every((name) => names.has(name))) throw new Error("Agent Browser lacks a fixture tool");
    };

    const call = async (tool: Tool, args: Record<string, string> = {}) => {
      if (closing) throw new Error("The background browser is closed");

      if (!bridge) throw new Error("Missing browser bridge");

      return structured(
        await client.callTool({ name: `agent_browser_${tool}`, arguments: args }, undefined, {
          timeout: CALL_TIMEOUT_MS,
        }),
      );
    };

    const inspect = async (): Promise<PageState> => {
      try {
        await call("open", { url });

        if (str((await call("get_url"))["url"]) !== url) return "unknown";
        const title = str((await call("get_title"))["title"]);

        return TITLES.get(title) ?? "unknown";
      } catch {
        return "unknown";
      }
    };

    const apply = async () => {
      // Click only on the fixture page that inspect() opened, never after a navigation elsewhere.
      if (str((await call("get_url"))["url"]) !== url) throw new Error("The browser left the fixture page");
      await call("click", { selector: SAVE });
    };

    return {
      report,
      connect,
      inspect,
      apply,
      close,
      get mode() {
        if (!launch) throw new Error("Missing browser launch");

        return launch.mode;
      },
    };
  } catch (error) {
    try {
      await close();
    } catch (cleanup) {
      throw new AggregateError([error, cleanup], "Background browser failed to open");
    }

    throw error;
  }
}
