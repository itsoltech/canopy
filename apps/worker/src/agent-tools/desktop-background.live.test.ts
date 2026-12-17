import { expect, test } from "bun:test";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { AgentTool } from "@canopy/contracts";
import { objectOf, parseObject, str, type JsonValue } from "@canopy/domain/json";
import { tempDirs } from "@canopy/testing";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import { createLocalAutomationMcp } from "../agent-tools-mcp/index.ts";
import { backgroundBinding } from "../agent-tools-mcp/desktop-background.ts";
import { AgentTools } from "./index.ts";
import { macSessionReader } from "./mac-session.ts";
import { toolEnvironment } from "./paths.ts";

const temporary = tempDirs();

const live =
  process.platform === "darwin" && process.env["CANOPY_LIVE"] === "1" && process.env["CANOPY_LIVE_LOCKED_MAC"] === "1";

const app = "CanopyBackgroundProbe";

function buildProbe(dir: string) {
  const contents = join(dir, app + ".app", "Contents");
  const bin = join(contents, "MacOS", app);
  mkdirSync(join(contents, "MacOS"), { recursive: true });
  writeFileSync(
    join(contents, "Info.plist"),
    `<plist version="1.0"><dict>
    <key>CFBundleName</key><string>${app}</string>
    <key>CFBundleIdentifier</key><string>app.canopy.test.background</string>
    <key>CFBundleExecutable</key><string>${app}</string>
    <key>CFBundlePackageType</key><string>APPL</string>
  </dict></plist>`,
  );
  const source = join(import.meta.dir, "fixtures/desktop-background.m");

  const built = Bun.spawnSync(["/usr/bin/clang", "-fobjc-arc", source, "-framework", "AppKit", "-o", bin], {
    timeout: 60_000,
  });

  if (!built.success) throw new Error(built.stderr.toString());

  return bin;
}

function buttonRef(tree: JsonValue): string | undefined {
  const node = objectOf(tree);

  if (node["name"] === "Confirm sample") return str(node["ref_id"]);
  const children = node["children"];

  if (!Array.isArray(children)) return;

  for (const child of children) {
    const found = buttonRef(child);

    if (found) return found;
  }

  return undefined;
}

test.skipIf(!live)(
  "a manually locked Mac delivers a headless click to a dedicated AppKit window",
  async () => {
    const cli = process.env["CANOPY_LIVE_DESKTOP"] || Bun.which("agent-desktop");
    const read = macSessionReader();

    if (!cli || !read) throw new Error("Set CANOPY_LIVE_DESKTOP to the pinned Agent Desktop executable on a Mac.");
    const dir = temporary("canopy-locked-mac-");
    const binary = buildProbe(dir);
    const thread = crypto.randomUUID();

    const manager = new AgentTools({
      dataDir: dir,
      probe: { which: (name) => (name === "agent-desktop" ? cli : null) },
      send: () => {},
      progress: () => {},
    });

    const client = new Client({ name: "Canopy locked Mac test", version: "1" });
    let bridge: ReturnType<typeof createLocalAutomationMcp> | undefined;

    try {
      await manager.report();
      const servers = manager.localMcpServers([AgentTool.DESKTOP], thread);
      const bindings = new Map<string, z.infer<typeof backgroundBinding>>();
      bridge = createLocalAutomationMcp({
        servers,
        env: { ...toolEnvironment(process.env), AGENT_DESKTOP_HOME: join(dir, "state") },
        authorize: async (name, tool, args, _signal, id) => {
          if (name !== "agent_desktop" || tool !== "desktop_background") throw new Error("Unexpected tool");
          const input = parseObject(args);
          const binding = backgroundBinding.parse(input);

          if (!binding.locked || input["app"] !== app) throw new Error("Unexpected session or app");

          if (input["action"] === "click" && binding.controlRole !== "button") throw new Error("Unexpected control");
          bindings.set(id, binding);

          return () => bindings.delete(id);
        },
        context: (id) => {
          const binding = bindings.get(id);

          if (!binding) throw new Error("Missing background approval");

          return { background: { ...binding, live: () => true } };
        },
      });
      const endpoint = bridge.servers[0];

      if (!endpoint) throw new Error("Check Agent Desktop version, Accessibility and Screen Recording.");
      await client.connect(
        new StreamableHTTPClientTransport(new URL(endpoint.url), { requestInit: { headers: endpoint.headers } }),
      );
      const probe = spawn(binary, { stdio: ["ignore", "pipe", "inherit"], timeout: 95_000, killSignal: "SIGKILL" });
      const exited = once(probe, "close");
      const lines = createInterface({ input: probe.stdout })[Symbol.asyncIterator]();

      try {
        const window_id = z
          .string()
          .regex(/^w-[1-9]\d*$/)
          .parse((await lines.next()).value);

        const deadline = performance.now() + 60_000;

        while (read() !== "locked" && performance.now() < deadline) await Bun.sleep(200);
        expect(read()).toBe("locked");
        // Ordinary reads must become separately approved background actions before native dispatch.
        const listing = await client.callTool({ name: "desktop_list_windows", arguments: { app } });
        expect(listing.structuredContent).toMatchObject({ windows: [{ window_id }] });
        expect(read()).toBe("locked");
        const result = await client.callTool({ name: "desktop_snapshot", arguments: { app, window_id } });
        expect(result.isError).toBe(false);
        const data = z.object({ data: z.object({ tree: z.json() }) }).parse(result.structuredContent);
        const ref_id = buttonRef(data.data.tree);

        if (!ref_id) throw new Error("Missing sample button");
        expect(read()).toBe("locked");

        const click = await client.callTool({
          name: "desktop_background",
          arguments: { app, window_id, action: "click", ref_id },
        });

        expect(click.isError).toBe(false);
        expect((await lines.next()).value).toBe("confirmed");
        expect(read()).toBe("locked");
      } finally {
        if (probe.exitCode === null && probe.signalCode === null) probe.kill("SIGKILL");
        await exited;
      }
    } finally {
      await client.close();
      await bridge?.close();
      await manager.close();
    }
  },
  190_000,
);
