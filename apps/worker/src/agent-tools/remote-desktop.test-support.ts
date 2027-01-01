import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { AgentTool, RunAgentToolSchema, type RunAgentTool } from "@canopy/contracts";
import type { JsonObject, JsonValue } from "@canopy/domain/json";
import { z } from "zod";
import type { GatewayLink } from "../gateway-link/index.ts";
import { executable, fixture } from "./fixtures.test-support.ts";
import { AgentTools } from "./index.ts";
import type { MacSessionState } from "./mac-session.ts";
import { agentToolSpec } from "./specs.ts";

const string = { type: "string" };
const window_id = "w-41";
const app = "Editor";
const owner = { pid: 56, process_instance: "macos-proc-v1:56:41" };
const thread = "remote-635f98fb-b165-4789-a823-6407db7ec9e6";
const event = z.object({ name: z.string(), args: z.record(z.string(), z.json()), headed: z.boolean() });

function install(dir: string, path: string, platform: "linux" | "darwin") {
  const server = join(import.meta.dir, "desktop-cursor-fixture.test-support.ts");
  const version = agentToolSpec(AgentTool.DESKTOP).version;

  executable(
    path,
    `
    if (process.argv.includes("--version")) console.log(${JSON.stringify(version)});
    else if (process.argv.includes("status")) console.log(JSON.stringify({ok:true, data:{
      platform:${JSON.stringify(platform === "darwin" ? "macos" : "linux")}, supported_surfaces:["window"],
      permissions:{accessibility:{state:"granted"},screen_recording:{state:"granted"}}
    }}));
    else if (process.argv.includes("mcp")) {
      process.argv.splice(2, 0, ${JSON.stringify(dir)}, "--record-background");
      await import(${JSON.stringify(server)});
    } else throw new Error("Unexpected Desktop operation");
  `,
  );

  const catalog = {
    desktop_status: {},
    desktop_click: { ref_id: string },
    desktop_set_value: { ref_id: string, value: string },
    desktop_type: { ref_id: string, text: string },
    desktop_focus_window: { window_id: { ...string, maxLength: 8 } },
    desktop_press: { app: string, combo: string },
    desktop_snapshot: { app: string, window_id: string, interactive_only: { type: "boolean" } },
    desktop_list_windows: { app: string },
    desktop_list_apps: { app: string },
    desktop_mouse_click: { xy: string },
    desktop_launch: { app: string, activate: { type: "boolean" } },
    desktop_screenshot: { app: string, output_path: string },
    desktop_clipboard_get: { format: { ...string, enum: ["text", "png"] } },
    desktop_open_system_surface: { surface: { ...string, enum: ["dock", "undocumented"] } },
    desktop_batch: { commands_json: string },
    desktop_request_elevated_input: { window_id: string },
  };

  const tools = Object.entries(catalog).map(([name, properties]) => ({
    name,
    inputSchema: { type: "object", properties },
  }));

  writeFileSync(join(dir, "desktop-catalog.json"), JSON.stringify({ tools }));
}

export async function remoteDesktopFixture(platform: "linux" | "darwin" = "darwin") {
  const f = fixture();
  install(f.dir, f.path(AgentTool.DESKTOP), platform);
  const log = join(f.dir, "background-calls");
  writeFileSync(log, "");

  const state = {
    session: thread,
    locked: false,
    physical: false,
    revision: "initial",
    read: (): MacSessionState => "on_console",
    live: () => true,
  };

  const tools = new AgentTools({
    dataDir: f.dir,
    probe: { which: f.which, platform },
    env: { ...f.env, PATH: join(f.dir, "bin") + ":" + f.env.PATH, XDG_DATA_DIRS: f.dir },
    ...(platform === "darwin" && { macSessionReader: () => state.read() }),
    send: () => {},
    progress: () => {},
  });

  await tools.report();
  const closed = Promise.withResolvers<Awaited<GatewayLink["closed"]>>();
  const link = { closed: closed.promise };
  tools.remoteDesktops.attach(link);

  const run = (command: RunAgentTool, id: string = Bun.randomUUIDv7()) =>
    tools.remoteDesktops.run(command, id, link, () => state.live());

  const call = (name: string, input: JsonObject, operation = "mcp") =>
    create(RunAgentToolSchema, {
      tool: AgentTool.DESKTOP,
      session: state.session,
      operation,
      desktopMcp: {
        name,
        argumentsJson: JSON.stringify(input),
        allowPhysicalInput: state.physical,
        allowLockedUse: state.locked,
        grantRevision: state.revision,
      },
    });

  const reply = (command: string, data: JsonValue) =>
    writeFileSync(
      join(f.dir, "desktop_" + command.replaceAll("-", "_") + ".json"),
      JSON.stringify({ ok: true, command, data }),
    );

  reply("list-apps", { apps: [{ ...owner, presentation: "foreground", name: app, bundle_id: "test.editor" }] });
  reply("list-windows", [{ ...owner, app_name: app, id: window_id, title: "Test", accessible: true }]);
  reply("snapshot", { app, window: { id: window_id }, snapshot_id: "snap01", tree: {} });
  reply("click", {});
  reply("focus-window", {});
  reply("press", {});

  const refuseForeground = (command: "click" | "set-value", delivery = "not_delivered") => {
    const refusal = {
      ok: false,
      command,
      error: {
        message: "private diagnostic",
        code: "POLICY_DENIED",
        details: { foreground_effect: true, check: "foreground", effect: "focus_steal" },
        disposition: { delivery, retry: "safe" },
        recovery: {
          retryable: true,
          requires_fresh_snapshot: false,
          strategy: "request_explicit_policy_then_retry_original",
        },
      },
    };

    writeFileSync(join(f.dir, "desktop_" + command.replaceAll("-", "_") + ".json"), JSON.stringify(refusal));
  };

  const ref = (role: string) => {
    const root = join(f.dir, ".agent-desktop", "sessions", thread, "snapshots", "snap01");
    mkdirSync(root, { recursive: true, mode: 0o700 });
    const entry = { ...owner, source_app: app, source_window_id: window_id, source_surface: "window", role };
    writeFileSync(join(root, "refmap.json"), JSON.stringify({ inner: { "@e4": entry } }), { mode: 0o600 });
  };

  return {
    dir: f.dir,
    thread,
    state,
    call,
    run,
    ref,
    refuseForeground,
    disconnect: () => closed.resolve({}),
    cancel: (target: string) =>
      run(
        create(RunAgentToolSchema, {
          tool: AgentTool.DESKTOP,
          operation: "cancel-desktop",
          session: state.session,
          target,
        }),
      ),
    events: () =>
      readFileSync(log, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => event.parse(JSON.parse(line))),
    close: () => tools.close(),
  };
}
