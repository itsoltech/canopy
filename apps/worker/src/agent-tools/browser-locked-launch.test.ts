import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { AgentTool, AgentToolSessionDefaultsSchema, RunAgentToolSchema } from "@canopy/contracts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import { PreviewRuntime } from "../agent-preview/runtime.ts";
import { createLocalAutomationMcp } from "../agent-tools-mcp/index.ts";
import { BrowserLaunches } from "./browser-launches.ts";
import { settleLockedLaunch } from "./browser-defaults.ts";
import { AgentTools } from "./index.ts";
import { executable, fixture } from "./fixtures.test-support.ts";
import type { MacSessionState } from "./mac-session.ts";
import { agentToolSession } from "./scope.ts";
import { agentToolSpec } from "./specs.ts";

const cliEvent = z.object({ args: z.array(z.string()) });
const echoed = z.object({ arguments: z.object({ headed: z.boolean().optional() }).passthrough() });
const textResult = z.object({ content: z.array(z.object({ type: z.literal("text"), text: z.string() })).min(1) });

/** A worker on a Mac whose lock the test controls, with a native browser CLI that records every launch flag. */
function lockedMac(platform: NodeJS.Platform = "darwin") {
  const f = fixture();
  const statePath = join(f.dir, "browser-state.json");
  const log = join(f.dir, "cli.jsonl");
  const events = join(f.dir, "mcp-events.jsonl");
  const server = join(import.meta.dir, "../agent-tools-mcp/fixtures/server.ts");
  writeFileSync(statePath, JSON.stringify({ launched: false }));
  writeFileSync(log, "");
  writeFileSync(events, "");

  executable(
    f.path(AgentTool.BROWSER),
    `
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const output = data => console.log(JSON.stringify({success: true, data}));
if (args.includes("--version")) { console.log(${JSON.stringify(agentToolSpec(AgentTool.BROWSER).version)}); process.exit(0); }
if (args.includes("doctor")) { console.log(JSON.stringify({success:true,checks:[{id:"launch.elapsed",status:"pass",message:"Ready"}]})); process.exit(0); }
if (args.includes("mcp")) {
 process.env.CANOPY_MCP_BROWSER_POLICY = "1";
 process.argv[2] = ${JSON.stringify(events)};
 await import(${JSON.stringify(server)});
} else {
 appendFileSync(${JSON.stringify(log)}, JSON.stringify({args}) + "\\n");
 const state = JSON.parse(readFileSync(${JSON.stringify(statePath)}, "utf8"));
 if (args.includes("cdp-url")) console.log(JSON.stringify({success:false,error:"CDP unavailable in fixture"}));
 else if (args.includes("session") && state.unreadable) output({active:true,runtime:null,runtimeError:"Runtime unavailable"});
 else if (args.includes("session")) output({active:state.launched,runtime:state.launched ? {browserLaunched:true,launchHash:"fixture"} : null,runtimeError:null});
 else { writeFileSync(${JSON.stringify(statePath)}, JSON.stringify({launched:true})); output({}); }
}
`,
  );

  let session: MacSessionState = "on_console";

  // The same data directory and native session survive a worker restart.
  const start = () => {
    const worker = new AgentTools({
      dataDir: f.dir,
      env: f.env,
      probe: { which: f.which, platform },
      macSessionReader: () => session,
      send: () => {},
      progress: () => {},
    });

    return { worker, ready: worker.report() };
  };

  let { worker: tools, ready } = start();
  const threadId = "locked-thread";
  const env = Object.fromEntries(Object.entries(f.env).filter((entry): entry is [string, string] => !!entry[1]));

  const defaults = create(AgentToolSessionDefaultsSchema, {
    browser: { showWindow: true, viewportWidth: 1280, viewportHeight: 800 },
  });

  // A fresh descriptor and bridge for each turn, as the worker creates them.
  async function turn() {
    await ready;
    const servers = tools.localMcpServers([AgentTool.BROWSER], threadId, defaults);
    const bridge = createLocalAutomationMcp({ servers, env, authorize: async () => {} });
    const client = new Client({ name: "Canopy locked Mac fixture", version: "1" });
    const endpoint = bridge.servers[0];

    if (!endpoint) throw new Error("Missing browser endpoint");
    await client.connect(new StreamableHTTPClientTransport(new URL(endpoint.url), { requestInit: endpoint }));

    return {
      client,
      /** The headed argument the native MCP server received for this navigation. */
      async open(url: string) {
        const result = textResult.parse(await client.callTool({ name: "agent_browser_open", arguments: { url } }));

        return echoed.parse(JSON.parse(result.content[0]?.text ?? "")).arguments.headed;
      },
      async close() {
        await client.close();
        await bridge.close();
      },
    };
  }

  return {
    get tools() {
      return tools;
    },
    async restart() {
      await tools.close();
      ({ worker: tools, ready } = start());
    },
    threadId,
    defaults,
    turn,
    lock(state: MacSessionState) {
      session = state;
    },
    leaveBrowserRunning() {
      writeFileSync(statePath, JSON.stringify({ launched: true }));
    },
    stopBrowser() {
      writeFileSync(statePath, JSON.stringify({ launched: false }));
    },
    hideSession() {
      writeFileSync(statePath, JSON.stringify({ launched: false, unreadable: true }));
    },
    cli: () =>
      readFileSync(log, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => cliEvent.parse(JSON.parse(line)).args),
  };
}

const launchFlag = (args: string[]) => args[args.indexOf("--headed") + 1];

test("a lock after tool listing starts the requested window headless and the session keeps that launch", async () => {
  const mac = lockedMac();
  const first = await mac.turn();
  let second: Awaited<ReturnType<typeof mac.turn>> | undefined;

  try {
    await first.client.listTools();
    mac.lock("locked");
    expect(await first.open("https://example.test")).toBe(false);

    // Every session command of the call, including the managed Chrome address read, uses the locked launch.
    const flagged = mac.cli().filter((args) => args.includes("--headed"));
    expect(flagged.some((args) => args.includes("cdp-url"))).toBe(true);
    expect(flagged.some((args) => args.includes("viewport"))).toBe(true);
    expect(new Set(flagged.map(launchFlag))).toEqual(new Set(["false"]));
    // The running-browser check never carries a launch flag that could relaunch a live window.
    expect(mac.cli()[0]).toEqual(["--json", "--session", agentToolSession(mac.threadId), "session", "info"]);

    // Unlocking never reconfigures the live headless browser, in this turn or the next one.
    mac.lock("on_console");
    expect(await first.open("https://example.test/again")).toBe(false);
    second = await mac.turn();
    expect(await second.open("https://example.test/next")).toBe(false);

    // A restarted worker, now unlocked, keeps the headless Chrome it recorded instead of relaunching it.
    await second.close();
    await first.close();
    await mac.restart();
    second = await mac.turn();
    expect(await second.open("https://example.test/restarted")).toBe(false);

    // Closing the session ends the pin: the next browser opens the requested window again.
    await second.client.callTool({ name: "agent_browser_close", arguments: {} });
    expect(await second.open("https://example.test/window")).toBe(true);
  } finally {
    await Promise.all([first.close(), second?.close()]);
    await mac.tools.close();
  }
});

test("a lock never changes a window that is already running", async () => {
  const mac = lockedMac();
  const pinned = await mac.turn();

  try {
    expect(await pinned.open("https://example.test")).toBe(true);
    mac.lock("locked");
    expect(await pinned.open("https://example.test/locked")).toBe(true);

    // Once that Chrome has closed or expired, nothing is discarded: the next one starts headless.
    mac.stopBrowser();
    expect(await pinned.open("https://example.test/expired")).toBe(false);
  } finally {
    await pinned.close();
    await mac.tools.close();
  }

  // After a worker restart the native session can still run its window: keep it instead of relaunching.
  const restarted = lockedMac();
  restarted.leaveBrowserRunning();
  restarted.lock("locked");
  const resumed = await restarted.turn();

  try {
    expect(await resumed.open("https://example.test/resumed")).toBe(true);
  } finally {
    await resumed.close();
    await restarted.tools.close();
  }
});

test("Preview keeps a surviving window on a locked Mac before any navigation", async () => {
  const mac = lockedMac();
  mac.leaveBrowserRunning();
  mac.lock("locked");

  try {
    const resolved = await mac.tools.resolvePreviewScope(
      create(RunAgentToolSchema, { tool: AgentTool.BROWSER, operation: "screenshot", session: mac.threadId }),
      mac.defaults,
    );

    const preview = new PreviewRuntime(resolved, AbortSignal.timeout(5_000));
    await preview.command(["stream", "status"]);
    await preview.command(["tab", "list"]);
    await preview.command(["tab", "close", "sample-tab"]);
    const commands = mac.cli().filter((args) => args.includes("stream") || args.includes("tab"));
    expect(commands.map(launchFlag)).toEqual(["true", "true", "true"]);
  } finally {
    await mac.tools.close();
  }
});

test("a Preview resolved before the pin follows the launch an agent turn pinned", async () => {
  const mac = lockedMac();
  const turn = await mac.turn();
  const concurrent = await mac.turn();

  try {
    const stale = await mac.tools.resolvePreviewScope(
      create(RunAgentToolSchema, { tool: AgentTool.BROWSER, operation: "screenshot", session: mac.threadId }),
      mac.defaults,
    );

    expect(stale.env["AGENT_BROWSER_HEADED"]).toBe("1");
    mac.lock("locked");
    expect(await turn.open("https://example.test")).toBe(false);
    mac.lock("on_console");
    expect(stale.env["AGENT_BROWSER_HEADED"]).toBe("0");
    // A second bridge created before the first launch must keep following the same pin.
    expect(await concurrent.open("https://example.test/other")).toBe(false);
    await concurrent.client.callTool({ name: "agent_browser_close", arguments: {} });
    expect(await turn.open("https://example.test/new")).toBe(true);
    expect(stale.env["AGENT_BROWSER_HEADED"]).toBe("1");
  } finally {
    await concurrent.close();
    await turn.close();
    await mac.tools.close();
  }
});

test("Preview resolved on a locked Mac follows the launch pinned at first use", async () => {
  const mac = lockedMac();

  const preview = () =>
    mac.tools.resolvePreviewScope(
      create(RunAgentToolSchema, { tool: AgentTool.BROWSER, operation: "screenshot", session: mac.threadId }),
      mac.defaults,
    );

  try {
    mac.lock("locked");
    const locked = await preview();
    expect(locked.env["AGENT_BROWSER_HEADED"]).toBe("0");

    // Unlocked before first use: the owner's window opens and the resolved environment follows it in place.
    mac.lock("on_console");
    await locked.initializeBrowser?.("agent_browser_open", AbortSignal.timeout(5_000));
    expect(locked.env["AGENT_BROWSER_HEADED"]).toBe("1");
    expect(
      mac
        .cli()
        .filter((args) => args.includes("viewport"))
        .map(launchFlag),
    ).toEqual(["true"]);
  } finally {
    await mac.tools.close();
  }
});

test("other systems ignore the Mac session reader", async () => {
  const linux = lockedMac("linux");

  try {
    linux.lock("locked");

    const resolved = await linux.tools.resolvePreviewScope(
      create(RunAgentToolSchema, { tool: AgentTool.BROWSER, operation: "screenshot", session: linux.threadId }),
      linux.defaults,
    );

    // Without a display the requested window is the private virtual screen, exactly as before.
    expect(resolved.env["AGENT_BROWSER_HEADED"]).toBe("1");
    expect(resolved.env["AGENT_BROWSER_ARGS"]).toContain("--ozone-platform=headless");
  } finally {
    await linux.tools.close();
  }
});

test("a locked Mac with an unreadable browser session refuses before any launch", async () => {
  const mac = lockedMac();
  mac.hideSession();
  mac.lock("locked");
  const locked = await mac.turn();

  try {
    const refusal = textResult.parse(
      await locked.client.callTool({ name: "agent_browser_open", arguments: { url: "https://example.test" } }),
    );

    expect(refusal.content[0]?.text).toContain("Unlock the Mac, or close the browser session");
    expect(mac.cli().filter((args) => !args.includes("info"))).toEqual([]);
  } finally {
    await locked.close();
    await mac.tools.close();
  }
});

test("one lock sample chooses and pins the launch, so a later lock cannot switch a checked window", async () => {
  const samples: MacSessionState[] = ["on_console"];

  const launches = new BrowserLaunches(
    () => ({ platform: "darwin", env: {} }),
    () => samples.shift() ?? "locked",
  );

  const launch = launches.resolve("race", undefined, true);

  await settleLockedLaunch("unused", {}, "race", launch, AbortSignal.timeout(1_000), true);

  expect(samples).toEqual([]);
  expect(launch.mode).toBe("window");
  expect(launches.resolve("race", undefined, true)).toBe(launch);
});
