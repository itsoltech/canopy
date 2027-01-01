import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { AgentTool, AgentToolSessionDefaultsSchema, RunAgentToolSchema } from "@canopy/contracts";
import { desktopError } from "@canopy/domain/remote-desktop-errors";
import type { JsonObject } from "@canopy/domain/json";
import sharp from "sharp";
import { AgentTools } from "./index.ts";
import { agentToolInfo, discoverAgentTool, discoverAgentTools } from "./probe.ts";
import { managedPrefix } from "./paths.ts";
import { agentToolSpec } from "./specs.ts";
import { runAgentToolOperation } from "./operations.ts";
import { executable, fixture } from "./fixtures.test-support.ts";
import { remoteDesktopFixture } from "./remote-desktop.test-support.ts";
import { agentToolSession } from "./scope.ts";

const request = (tool: AgentTool, operation: string, target = "", value = "", platform = "") =>
  create(RunAgentToolSchema, { tool, operation, target, value, platform });

const desktop = AgentTool.DESKTOP;
const browser = AgentTool.BROWSER;
const device = AgentTool.DEVICE;

test("the remote Desktop catalog intersects the installed schemas and blocks legacy fields and physical input", async () => {
  const f = await remoteDesktopFixture("linux");
  const { call, run, state } = f;

  const catalog = async (name?: string) => {
    const output = await run(call("desktop_tools", name ? { name } : {}, "catalog"));
    expect(output.desktopError).toBe("");

    return JSON.parse(output.text);
  };

  try {
    const { tools, ...permissions } = await catalog();
    expect(permissions).toEqual({ allow_physical_input: false, allow_locked_use: false });
    expect(tools).toContain("desktop_focus_window");
    expect(tools).not.toContain("desktop_batch");
    expect(tools).not.toContain("desktop_request_elevated_input");
    expect(tools).not.toContain("desktop_background");
    expect((await catalog("desktop_screenshot")).inputSchema.properties).toEqual({ app: { type: "string" } });
    expect((await catalog("desktop_type")).inputSchema.required).toContain("text");
    expect((await catalog("desktop_clipboard_get")).inputSchema.properties.format.enum).toEqual(["text"]);
    expect((await catalog("desktop_open_system_surface")).inputSchema.properties.surface.enum).toEqual(["dock"]);
    const focus = { window_id: "w-41" };

    for (const invalid of [
      call("desktop_tools", {}),
      call("desktop_focus_window", focus, "catalog"),
      call("desktop_focus_window", focus, "snapshot"),
      call("desktop_screenshot", { output_path: "capture.png" }),
      call("desktop_snapshot", { session: "other" }),
      call("desktop_request_elevated_input", focus),
      call("desktop_batch", { commands_json: "[]" }),
      { ...call("desktop_focus_window", focus), app: "Other" },
      { ...call("desktop_focus_window", focus), session: "thread" },
    ])
      expect((await run(invalid)).desktopError).toBe(desktopError.arguments);

    expect((await run(call("desktop_focus_window", focus))).desktopError).toBe(desktopError.foreground);
    expect((await run(call("desktop_press", { app: "Editor", combo: "enter" }))).desktopError).toBe(
      desktopError.foreground,
    );
    expect((await run(call("desktop_mouse_click", { xy: "10,20" }))).desktopError).toBe(desktopError.foreground);
    expect((await run(call("desktop_launch", { app: "Editor", activate: true }))).desktopError).toBe(
      desktopError.foreground,
    );
    state.physical = true;
    expect(await catalog()).toMatchObject({ allow_physical_input: true, allow_locked_use: false });
    expect((await run(call("desktop_press", { app: "Editor", combo: "enter" }))).desktopError).toBe("");
    executable(join(f.dir, "bin", "private-action"), "");
    expect((await run(call("desktop_launch", { app: "private-action" }))).desktopError).toBe(desktopError.launch);
    state.revision = "";
    expect((await run(call("desktop_focus_window", focus))).desktopError).toBe(desktopError.arguments);
    state.revision = "initial";
    expect((await run(call("desktop_focus_window", { window_id: "w-1234567" }))).desktopError).toBe(
      desktopError.arguments,
    );
    expect(f.events().map((entry) => entry.name)).toEqual(["desktop_press"]);
    expect((await run(call("desktop_focus_window", focus))).desktopError).toBe("");
    state.physical = false;
    expect((await run(call("desktop_focus_window", focus))).desktopError).toBe(desktopError.foreground);
    expect(f.events().filter((entry) => entry.name === "desktop_focus_window")).toEqual([
      { name: "desktop_focus_window", headed: true, args: focus },
    ]);
  } finally {
    await f.close();
  }
});

test("the legacy remote Desktop CLI cannot grant physical key presses", async () => {
  const f = fixture();

  for (const prefix of ["bot-", "remote-"]) {
    const session = prefix + Bun.randomUUIDv7();
    const app = process.platform === "linux" ? "Editor" : "";
    const command = create(RunAgentToolSchema, { tool: desktop, operation: "press", session, value: "enter", app });
    await expect(runAgentToolOperation(command, f.path(desktop), f.env)).rejects.toThrow(desktopError.foreground);
  }

  expect(f.calls()).toEqual([]);
});

test("a locked Mac requires explicit permission and one verified background reference for the same turn", async () => {
  const f = await remoteDesktopFixture();
  const { call, run, state } = f;
  const target = { app: "Editor", window_id: "w-41" };
  const click = () => run(call("desktop_background", { ...target, action: "click", ref_id: "@snap01:e4" }));
  const snapshot = (id?: string) => run(call("desktop_snapshot", { ...target, interactive_only: true }), id);
  state.physical = true;
  state.read = () => "locked";

  try {
    expect((await snapshot()).desktopError).toBe(desktopError.locked);
    state.locked = true;
    expect((await run(call("desktop_press", { combo: "enter" }))).desktopError).toBe(desktopError.locked);
    expect(f.events()).toEqual([]);
    expect((await snapshot()).desktopError).toBe("");
    expect(f.events().at(-1)?.args).toEqual({ ...target, interactive_only: true });
    f.ref("unsupported");
    expect((await click()).desktopError).toBe(desktopError.unsupportedControl);
    f.ref("button");
    expect((await snapshot("cancelled-read")).desktopError).toBe("");
    await f.cancel("cancelled-read");
    expect((await click()).desktopError).toBe(desktopError.stale);
    expect((await snapshot()).desktopError).toBe("");
    state.revision = Bun.randomUUIDv7();
    expect((await click()).desktopError).toBe(desktopError.stale);
    expect((await snapshot()).desktopError).toBe("");
    state.session = "bot-" + Bun.randomUUIDv7();
    expect((await click()).desktopError).toBe(desktopError.stale);
    state.read = () => "on_console";
    const observed = await run(call("desktop_session_state", {}));
    expect(JSON.parse(observed.text)).toMatchObject({ data: { state: "on_console" } });
    state.read = () => "locked";
    state.session = f.thread;
    expect((await click()).desktopError).toBe(desktopError.stale);
    expect((await snapshot()).desktopError).toBe("");
    expect((await click()).desktopError).toBe("");
    expect((await click()).desktopError).toBe(desktopError.stale);
    expect(f.events().filter((entry) => entry.name === "desktop_click")).toEqual([
      { name: "desktop_click", args: { ref_id: "@snap01:e4" }, headed: false },
    ]);
    expect(f.events().every((entry) => !entry.headed)).toBe(true);
  } finally {
    await f.close();
  }
});

test("remote background recovery requires safe non-delivery and respects lock and physical input settings", async () => {
  const f = await remoteDesktopFixture();
  const target = { app: "Editor", window_id: "w-41" };

  const attempt = async (action: "click" | "set_value", expected: string) => {
    const snapshot = await f.run(f.call("desktop_background", { ...target, action: "snapshot" }));
    expect(snapshot.desktopError).toBe("");
    f.ref(action === "click" ? "button" : "textfield");
    const args = { ...target, action, ref_id: "@snap01:e4", ...(action === "set_value" && { value: "private input" }) };
    const result = await f.run(f.call("desktop_background", args));
    expect(result).toMatchObject({ desktopError: expected, text: "", mimeType: "" });
  };

  try {
    f.refuseForeground("click");
    await attempt("click", desktopError.foreground);
    f.state.physical = true;
    await attempt("click", desktopError.backgroundClick);
    f.refuseForeground("set-value");
    await attempt("set_value", desktopError.backgroundSetValue);
    f.refuseForeground("set-value", "unknown");
    await attempt("set_value", desktopError.uncertain);
    f.state.locked = true;
    f.state.read = () => "locked";
    await attempt("click", desktopError.backgroundLocked);
    expect(f.events().every((event) => !event.headed)).toBe(true);
    expect(f.events().filter(({ name }) => name === "desktop_click" || name === "desktop_set_value")).toHaveLength(5);
  } finally {
    await f.close();
  }
});

test("remote ref input starts in the background and cannot switch to physical input after admission ends", async () => {
  const f = await remoteDesktopFixture();
  const { call, run, state } = f;
  state.session = "bot-" + Bun.randomUUIDv7();
  state.physical = true;

  const click = () => run(call("desktop_click", { ref_id: "@snap01:e4" }));

  const deliveries = () =>
    f
      .events()
      .filter((entry) => entry.name === "desktop_click")
      .map((entry) => entry.headed);

  try {
    f.refuseForeground("click");
    writeFileSync(join(f.dir, "desktop_click.headed.json"), JSON.stringify({ ok: true, command: "click", data: {} }));
    expect((await click()).desktopError).toBe("");
    expect(deliveries()).toEqual([false, true]);
    state.live = () => deliveries().length < 3;
    expect((await click()).desktopError).toBe(desktopError.uncertain);
    expect(deliveries()).toEqual([false, true, false]);
  } finally {
    await f.close();
  }
});

test("remote Desktop cancels queued input by command ID, including an early cancellation and loss of the link", async () => {
  const f = await remoteDesktopFixture();
  const { call, run, state } = f;
  const press = () => call("desktop_press", { app: "Editor", combo: "enter" });

  const wait = async (id: string) => {
    const reading = Promise.withResolvers<void>();
    state.read = () => {
      reading.resolve();

      return "locked";
    };

    const pending = run(call("desktop_session_state", { wait_ms: 30_000 }), id);
    await Promise.race([
      reading.promise,
      pending.then(() => {
        throw new Error("Session observation failed to start");
      }),
    ]);

    return { pending };
  };

  try {
    expect((await run(call("desktop_press", { combo: "enter" }))).desktopError).toBe(desktopError.foreground);
    await f.cancel("early");
    expect((await run(press(), "early")).desktopError).toBe(desktopError.denied);
    const active = await wait("wait");
    const queued = run(press(), "press");
    state.session = "bot-" + Bun.randomUUIDv7();
    expect((await run(call("desktop_tools", {}, "catalog"))).desktopError).toBe("");
    state.session = f.thread;
    const ids = Array.from({ length: 30 }, () => Bun.randomUUIDv7());
    const pending = ids.map((id) => run(press(), id));
    expect((await run(press())).desktopError).toBe(desktopError.busy);
    await Promise.all(ids.map((id) => f.cancel(id)));
    await f.cancel("press");
    await f.cancel("wait");
    expect((await active.pending).desktopError).toBe(desktopError.uncertain);
    expect((await queued).desktopError).toBe(desktopError.denied);
    expect((await Promise.all(pending)).every((entry) => entry.desktopError === desktopError.denied)).toBe(true);
    state.read = () => "on_console";
    const next = run(press(), "next");
    await f.cancel("press");
    expect((await next).desktopError).toBe("");
    expect((await run(press(), "next")).desktopError).toBe(desktopError.denied);
    const disconnected = await wait("disconnect");
    f.disconnect();
    expect((await disconnected.pending).desktopError).toBe(desktopError.uncertain);
    expect((await run(press())).desktopError).toBe(desktopError.denied);
    expect(f.events().filter((entry) => entry.name === "desktop_press")).toHaveLength(1);
  } finally {
    await f.close();
  }
});

test("installed CLIs are ready from runtime checks without a marker, using the supplied environment", async () => {
  const f = fixture();
  const found = await discoverAgentTools({ which: f.which, env: f.env, platform: "linux" });

  expect(found.map((tool) => tool.ready)).toEqual([true, true, true]);
  expect(found.map((tool) => agentToolInfo(tool).stream)).toEqual([true, false, false]);
  expect(f.calls().every((call) => !call.privateEnv && call.setting === "preserved")).toBe(true);
  expect(f.calls().every((call) => call.displayAuthority === f.env.XAUTHORITY)).toBe(true);
  expect(
    f.calls().some((call) => call.tool === "agent-browser" && call.args.join(" ") === "doctor --offline --json"),
  ).toBe(true);
  expect(f.calls().some((call) => call.tool === "agent-desktop" && call.args.join(" ") === "status")).toBe(true);
});

test("AgentTools inherits the worker environment when no custom environment is supplied", async () => {
  const f = fixture();
  const previous = process.env["AGENT_TEST_SETTING"];
  process.env["AGENT_TEST_SETTING"] = "inherited-setting";

  try {
    const manager = new AgentTools({
      dataDir: f.dir,
      probe: { which: f.which, platform: "linux" },
      send: () => {},
      progress: () => {},
    });

    expect((await manager.probe()).tools?.every((tool) => tool.ready)).toBe(true);
    expect(f.calls().every((call) => !call.privateEnv && call.setting === "inherited-setting")).toBe(true);
  } finally {
    if (previous === undefined) delete process.env["AGENT_TEST_SETTING"];
    else process.env["AGENT_TEST_SETTING"] = previous;
  }
});

test("runtime loss, missing permissions and absent devices defeat version and old runtime markers", async () => {
  const f = fixture();
  mkdirSync(join(f.dir, "agent-tools"));
  writeFileSync(join(f.dir, "agent-tools", "agent-browser-runtime"), agentToolSpec(browser).version);
  f.state(browser, { ready: false });
  f.state(desktop, { denied: true });
  f.state(device, { ready: false });

  const manager = new AgentTools({
    dataDir: f.dir,
    probe: { which: f.which, platform: "linux" },
    env: f.env,
    send: () => {},
    progress: () => {},
  });

  expect((await manager.probe()).tools?.map((tool) => tool.ready)).toEqual([false, false, false]);
  expect(manager.localMcpServers([browser, desktop])).toEqual([]);
  const servers = manager.localMcpServers([device], "thread");
  expect(servers).toHaveLength(1);
  expect(servers[0]?.managed?.tools.map((tool) => tool.name)).toEqual(["acquire_device", "release_device"]);
  await expect(manager.run(request(device, "snapshot"))).rejects.toThrow();
  await expect(manager.run(request(browser, "snapshot"))).rejects.toThrow("Runtime is missing");
  f.state(desktop, { emptySurfaces: true });
  expect((await discoverAgentTool(agentToolSpec(desktop), { which: f.which, env: f.env })).ready).toBe(false);
});

test("desktop readiness ignores macOS screen recording state on Linux", async () => {
  const f = fixture();
  f.state(desktop, { screenRecording: "unknown" });

  const found = await discoverAgentTool(agentToolSpec(desktop), {
    which: f.which,
    env: f.env,
    platform: "linux",
  });

  expect(found.ready).toBe(true);
});

test("desktop readiness still requires screen recording on macOS", async () => {
  const f = fixture();
  f.state(desktop, { platform: "macos", screenRecording: "unknown" });

  const found = await discoverAgentTool(agentToolSpec(desktop), {
    which: f.which,
    env: f.env,
    platform: "darwin",
  });

  expect(found.ready).toBe(false);
  expect(found.detail).toContain("Allow Screen Recording in System Settings");
});

test("unsupported versions, platforms and malformed runtime responses never report ready", async () => {
  const f = fixture();
  f.state(browser, { version: "0.1.0" });
  f.state(desktop, { invalidJson: true });
  const found = await discoverAgentTools({ which: f.which, env: f.env });

  expect(found[0]?.ready).toBe(false);
  expect(found[0]?.detail).toContain("0.43.0");
  expect(found[1]?.ready).toBe(false);

  const unsupported = await discoverAgentTool(agentToolSpec(device), {
    which: f.which,
    env: f.env,
    platform: "freebsd",
  });

  expect(unsupported.ready).toBe(false);
  expect(unsupported.installable).toBe(false);
});

test("managed installs are discovered ahead of PATH and broken PATH copies do not mask working copies", async () => {
  const f = fixture();
  const spec = agentToolSpec(browser);
  const managed = executable(join(managedPrefix(f.dir, spec), "bin", spec.executable), f.script(browser));
  const found = await discoverAgentTool(spec, { dataDir: f.dir, which: f.which, env: f.env });

  expect(found.path).toBe(managed);
  expect(found.ready).toBe(true);
  const homeBin = executable(join(f.dir, ".local", "bin", "agent-browser"), f.script(browser));
  const badBin = join(f.dir, "bad-bin");
  executable(join(badBin, "agent-browser"), 'console.log("bad version"); process.exit(1);');
  const fallback = await discoverAgentTool(spec, { env: { ...f.env, PATH: badBin }, platform: "linux" });

  expect(fallback.path).toBe(homeBin);
  expect(fallback.ready).toBe(true);
});

test("CLI-specific operations preserve text literally and use correct desktop/device grammar", async () => {
  const f = fixture();
  const literal = "--session=attacker --config /tmp/payload $(touch never)\nsecond line";

  const cases = [
    {
      command: request(browser, "open", "https://example.test"),
      args: ["--json", "--headed", "false", "open", "https://example.test"],
    },
    {
      command: request(browser, "fill", "@e2", literal),
      args: ["--json", "--headed", "false", "fill", "@e2", "--", literal],
    },
    {
      command: request(browser, "type", "#field", literal),
      args: ["--json", "--headed", "false", "type", "#field", "--", literal],
    },
    { command: request(desktop, "type", "@s123:e2", literal), args: ["type", "--", "@s123:e2", literal] },
    { command: request(desktop, "fill", "@s123:e2", literal), args: ["set-value", "--", "@s123:e2", literal] },
    { command: request(desktop, "press", "Text Editor", "cmd+a"), args: ["press", "--app=Text Editor", "--", "cmd+a"] },
    {
      command: request(device, "type", "", literal, "android"),
      args: ["--json", "--platform", "android", "type", "--", literal],
    },
    {
      command: request(device, "fill", "@e3", literal, "ios"),
      args: ["--json", "--platform", "ios", "fill", "--", "@e3", literal],
    },
    {
      command: request(device, "press", "@e3", "", "android"),
      args: ["--json", "--platform", "android", "press", "--", "@e3"],
    },
  ];

  for (const { command, args } of cases) {
    const output = await runAgentToolOperation(command, f.path(command.tool), f.env);

    expect(JSON.parse(output.text).data).toEqual(args);
  }
});

test("option injection and unsupported target forms fail before spawning", async () => {
  const f = fixture();

  const cases = [
    request(browser, "open", "--cdp=attacker"),
    request(browser, "click", "--config=/tmp/config"),
    request(browser, "fill", "--session=other", "text"),
    request(desktop, "click", "--headed"),
    request(desktop, "type", "@e1", "text"),
    request(device, "open", "app", "", "--config=attacker"),
    request(device, "type", "@e2", "text"),
    request(browser, "eval", "process.exit()"),
    request(browser, "fill", "@e1", "bad\0text"),
  ];

  for (const command of cases)
    await expect(async () => runAgentToolOperation(command, f.path(command.tool), f.env)).toThrow();
  expect(f.calls()).toHaveLength(0);
});

test("identical operations are serialized and executed twice instead of coalesced", async () => {
  const f = fixture();
  f.state(browser, { delay: 35 });
  const command = request(browser, "click", "@e1");
  await Promise.all([
    runAgentToolOperation(command, f.path(browser), f.env),
    runAgentToolOperation(command, f.path(browser), f.env),
  ]);

  expect(f.calls().map((call) => call.event)).toEqual(["start", "end", "start", "end"]);
});

test("JSON errors with exit zero are failures and large single-line JSON remains usable", async () => {
  const f = fixture();
  f.state(device, { failOperation: true });
  await expect(runAgentToolOperation(request(device, "snapshot"), f.path(device), f.env)).rejects.toThrow("ref failed");
  f.state(device, { text: "x".repeat(5000) });
  const result = await runAgentToolOperation(request(device, "snapshot"), f.path(device), f.env);

  expect(JSON.parse(result.text).data).toHaveLength(5000);
  expect(result.truncated).toBe(false);
});

test("screenshots are size-checked, decoded and normalized as PNG before returning", async () => {
  const f = fixture();

  const png = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: "blue" } })
    .png()
    .toBuffer();

  f.state(browser, { screenshot: png.toString("base64") });
  const output = await runAgentToolOperation(request(browser, "screenshot"), f.path(browser), f.env);
  const info = await sharp(output.data).metadata();

  expect(output.mimeType).toBe("image/png");
  expect(info.format).toBe("png");
  expect(info.width).toBe(2000);
  expect(info.height).toBe(1000);
  f.state(browser, { oversize: true });
  await expect(runAgentToolOperation(request(browser, "screenshot"), f.path(browser), f.env)).rejects.toThrow(
    "larger than 4 MiB",
  );
  f.state(browser, { screenshot: Buffer.from("not an image").toString("base64") });
  await expect(runAgentToolOperation(request(browser, "screenshot"), f.path(browser), f.env)).rejects.toThrow(
    "not a PNG",
  );
  f.state(browser, { screenshot: png.subarray(0, 48).toString("base64") });
  await expect(runAgentToolOperation(request(browser, "screenshot"), f.path(browser), f.env)).rejects.toThrow();
  const privateFile = join(f.dir, "private.png");
  writeFileSync(privateFile, png);
  f.state(browser, { symlink: privateFile });
  await expect(runAgentToolOperation(request(browser, "screenshot"), f.path(browser), f.env)).rejects.toThrow();
});

test("MCP descriptors bind all automation tools to deterministic per-thread sessions", async () => {
  const f = fixture();

  const manager = new AgentTools({
    dataDir: f.dir,
    probe: { which: f.which, platform: "linux" },
    env: f.env,
    send: () => {},
    progress: () => {},
  });

  await manager.probe();
  const servers = manager.localMcpServers([browser, desktop, device]);

  expect(servers.map((server) => server.args)).toEqual([["mcp"], ["mcp"], ["mcp"]]);
  const first = manager.localMcpServers([browser, browser], "thread/one --config=other");
  const again = manager.localMcpServers([browser], "thread/one --config=other");
  const other = manager.localMcpServers([browser], "thread/two");

  expect(first[0]?.args).toEqual(again[0]?.args);
  expect(first).toHaveLength(1);
  expect(first[0]?.args).toEqual([
    "--session",
    expect.stringMatching(/^canopy-[a-f0-9]{32}$/),
    "mcp",
    "--tools",
    "core,tabs",
  ]);
  expect(first[0]?.args).not.toEqual(other[0]?.args);
  const deviceServer = manager.localMcpServers([device], "thread/one --config=other")[0];

  expect(deviceServer?.args).toEqual(["mcp"]);
  expect(deviceServer?.env?.AGENT_DEVICE_SESSION).toBe(first[0]?.args[1]);
  expect(Object.keys(deviceServer?.env ?? {})).toEqual(["AGENT_DEVICE_SESSION"]);
  expect(first[0]?.env?.AGENT_BROWSER_SESSION).toBe(first[0]?.args[1]);
  expect(Object.keys(first[0]?.env ?? {})).toEqual(["AGENT_BROWSER_SESSION"]);
  expect(manager.localMcpServers([desktop], "thread/one")[0]?.env).toBeUndefined();

  for (const tool of [browser, desktop, device]) {
    expect(manager.localMcpServers([tool], "thread/one --config=other")[0]?.scope).toEqual({
      tool,
      session: agentToolSession("thread/one --config=other"),
    });
    expect(manager.localMcpServers([tool], "thread/two")[0]?.scope?.session).not.toBe(first[0]?.args[1]);
  }
});

test("explicit sessions and selectors map to supported CLI arguments and UI/MCP use the same session", async () => {
  const f = fixture();

  const manager = new AgentTools({
    dataDir: f.dir,
    probe: { which: f.which, platform: "linux" },
    env: f.env,
    send: () => {},
    progress: () => {},
  });

  await manager.probe();
  const session = "01a1dfd5-16dc-7754-863a-37ab6f183c82";
  const readBrowser = create(RunAgentToolSchema, { tool: browser, operation: "snapshot", session });
  const result = await manager.run(readBrowser);

  expect(JSON.parse(result.text).data).toEqual(["--json", "--session", session, "--headed", "true", "snapshot"]);
  expect(manager.localMcpServers([browser], session)[0]?.args).toEqual([
    "--session",
    session,
    "mcp",
    "--tools",
    "core,tabs",
  ]);

  const cases = [
    {
      command: { tool: desktop, operation: "snapshot", app: "Text Editor", windowId: "123", session },
      args: ["--session", session, "snapshot", "--app=Text Editor", "--window-id=123", "-i"],
    },
    {
      command: { tool: desktop, operation: "press", value: "cmd+a", app: "Text Editor", windowId: "123" },
      args: ["press", "--app=Text Editor", "--window-id=123", "--", "cmd+a"],
    },
    { command: { tool: desktop, operation: "open", app: "Text Editor" }, args: ["launch", "--", "Text Editor"] },
    { command: { tool: desktop, operation: "close", app: "Text Editor" }, args: ["close-app", "--", "Text Editor"] },
    {
      command: {
        tool: device,
        operation: "open",
        app: "com.example.app",
        deviceId: "emulator-5554",
        platform: "android",
        session,
      },
      args: [
        "--json",
        "--session",
        session,
        "--platform",
        "android",
        "--serial",
        "emulator-5554",
        "open",
        "--",
        "com.example.app",
      ],
    },
    {
      command: { tool: device, operation: "snapshot", deviceId: "test-udid", platform: "ios" },
      args: ["--json", "--platform", "ios", "--udid", "test-udid", "snapshot", "-i"],
    },
  ];

  for (const { command, args } of cases) {
    const result = await runAgentToolOperation(create(RunAgentToolSchema, command), f.path(command.tool), f.env);

    expect(JSON.parse(result.text).data).toEqual(args);
  }
});

test("irrelevant selectors and selector controls are refused before spawning", async () => {
  const f = fixture();

  const cases = [
    { tool: browser, operation: "snapshot", app: "Finder" },
    { tool: browser, operation: "snapshot", session: "bad\nlabel" },
    { tool: desktop, operation: "snapshot", windowId: "--headed" },
    { tool: desktop, operation: "open", app: "Editor", windowId: "123" },
    { tool: desktop, operation: "click", target: "@s12:e1", app: "Editor" },
    { tool: desktop, operation: "click", target: "@s12:e1", windowId: "123" },
    { tool: desktop, operation: "snapshot", deviceId: "device" },
    { tool: device, operation: "snapshot", windowId: "123" },
    { tool: device, operation: "snapshot", app: "app" },
    { tool: device, operation: "snapshot", deviceId: "emulator-5554" },
    { tool: device, operation: "snapshot", deviceId: "web", platform: "web" },
    { tool: device, operation: "snapshot", deviceId: "--config", platform: "android" },
  ];

  for (const value of cases) {
    const command = create(RunAgentToolSchema, value);
    await expect(async () => runAgentToolOperation(command, f.path(command.tool), f.env)).toThrow();
  }

  expect(f.calls()).toHaveLength(0);
});

test("polling reuses readiness, failures invalidate it and explicit refresh forces a new check", async () => {
  const f = fixture();
  // Keep one doctor call per cache miss even on hosts with a second, system Chrome installation.
  const chrome = executable(join(f.dir, "chrome"), "");

  const manager = new AgentTools({
    dataDir: f.dir,
    probe: { which: f.which, platform: "linux" },
    env: { ...f.env, AGENT_BROWSER_EXECUTABLE_PATH: chrome },
    send: () => {},
    progress: () => {},
  });

  await manager.probe();

  const doctors = () =>
    f.calls().filter((call) => call.tool === "agent-browser" && call.event === "start" && call.args[0] === "doctor")
      .length;

  const initial = doctors();

  for (const session of ["first", "second"])
    await manager.resolvePreviewScope(create(RunAgentToolSchema, { tool: browser, operation: "screenshot", session }));

  expect(doctors()).toBe(initial);
  await manager.run(request(browser, "snapshot"));
  await manager.run(request(browser, "snapshot"));

  expect(doctors()).toBe(initial);
  f.state(browser, { failOperation: true });
  await expect(manager.run(request(browser, "snapshot"))).rejects.toThrow("ref failed");
  f.state(browser, { ready: false });
  await expect(manager.run(request(browser, "snapshot"))).rejects.toThrow("Runtime is missing");
  expect(doctors()).toBe(initial + 1);
  f.state(browser, {});
  await manager.probe();
  expect(doctors()).toBe(initial + 2);
  await manager.run(request(browser, "snapshot"));
  executable(f.path(browser), f.script(browser, "0.1.0"));
  await expect(
    manager.resolvePreviewScope(
      create(RunAgentToolSchema, { tool: browser, operation: "screenshot", session: "first" }),
    ),
  ).rejects.toThrow("found 0.1.0");
});

test("Desktop Preview shares machine status but verifies Windows permissions for the requested session", async () => {
  const f = fixture();
  const scope = create(RunAgentToolSchema, { tool: desktop, operation: "screenshot", session: "thread" });

  for (const platform of ["linux", "win32"] as const) {
    const manager = new AgentTools({
      dataDir: f.dir,
      probe: { which: (name) => (name === "agent-desktop" ? f.path(desktop) : null), platform },
      env: f.env,
      send: () => {},
      progress: () => {},
    });

    try {
      f.state(desktop, { platform: platform === "win32" ? "windows" : "linux" });
      await manager.probe();
      const before = f.calls().length;

      if (platform === "win32") {
        f.state(desktop, { platform: "windows", denied: true });
        await expect(manager.resolvePreviewScope(scope)).rejects.toThrow("Grant Accessibility");
        expect(f.calls().at(-1)?.args).toEqual(["--session", "thread", "status"]);
      } else {
        expect((await manager.resolvePreviewScope(scope)).executable).toBe(f.path(desktop));
        expect(f.calls()).toHaveLength(before);
        f.state(desktop, { denied: true });
        await manager.probe();
        await expect(manager.resolvePreviewScope(scope)).rejects.toThrow("Grant Accessibility");
      }
    } finally {
      await manager.close();
    }
  }
});

test("wire text truncation counts UTF-8 bytes including the marker", async () => {
  const f = fixture();
  f.state(device, { text: "€".repeat(180_000) });
  const result = await runAgentToolOperation(request(device, "snapshot"), f.path(device), f.env);

  expect(result.truncated).toBe(true);
  expect(Buffer.byteLength(result.text)).toBeLessThanOrEqual(512 * 1024);
  expect(result.text.endsWith("\n[output truncated]")).toBe(true);
  expect(result.text.includes("\ufffd")).toBe(false);
});

test("an operation that expires waiting for the shared CLI is never executed later", async () => {
  const f = fixture();
  f.state(browser, { delay: 2700 });
  const command = request(browser, "click", "@e1");
  const first = runAgentToolOperation(command, f.path(browser), f.env);
  const second = runAgentToolOperation(command, f.path(browser), f.env);
  await expect(second).rejects.toThrow("busy");
  await first;

  expect(f.calls().map((call) => call.event)).toEqual(["start", "end"]);
});

test("Browser keeps the worker desktop private and only opens a window for a newly opted-in session", async () => {
  const f = fixture();
  const env = { ...f.env, DISPLAY: ":42", WAYLAND_DISPLAY: "wayland-fixture", AGENT_BROWSER_HEADED: "1" };

  const manager = new AgentTools({
    dataDir: f.dir,
    env,
    probe: { which: f.which, platform: "linux" },
    send: () => {},
    progress: () => {},
  });

  const preview = (session: string, showWindow: boolean) =>
    manager.resolvePreviewScope(
      create(RunAgentToolSchema, { tool: browser, operation: "screenshot", session }),
      create(AgentToolSessionDefaultsSchema, { browser: { showWindow } }),
    );

  try {
    const hidden = await preview("background", false);
    expect(hidden.env["DISPLAY"]).toBeUndefined();
    expect(hidden.env["WAYLAND_DISPLAY"]).toBeUndefined();
    expect(hidden.env["XAUTHORITY"]).toBeUndefined();
    expect(hidden.env["AGENT_BROWSER_ARGS"]).toContain("--ozone-platform=headless");
    expect((await preview("background", true)).env["DISPLAY"]).toBe(":42");
    await hidden.initializeBrowser?.("agent_browser_open", AbortSignal.timeout(2000));
    expect((await preview("background", true)).env["DISPLAY"]).toBeUndefined();
    await manager.run(create(RunAgentToolSchema, { tool: browser, operation: "close", session: "background" }));
    expect((await preview("background", true)).env["DISPLAY"]).toBe(":42");
    const visible = await preview("foreground", true);
    expect(visible.env["DISPLAY"]).toBe(":42");
    expect(visible.env["AGENT_BROWSER_ARGS"]).toBeUndefined();
    expect(visible.env["AGENT_BROWSER_HEADED"]).toBe("1");
  } finally {
    await manager.close();
  }
});

test("Chrome is selected only after a successful launch check and the managed runtime remains a fallback", async () => {
  const f = fixture();
  const chrome = executable(join(f.dir, "Google", "Chrome", "Application", "chrome.exe"), "");
  const env = { ...f.env, LOCALAPPDATA: f.dir };
  const probe = { env, platform: "win32" as const, which: f.which };
  const discover = () => discoverAgentTool(agentToolSpec(browser), probe);
  expect((await discover()).browserExecutable).toBe(chrome);
  executable(
    f.path(browser),
    `
    if (process.argv.includes("doctor") && process.env.AGENT_BROWSER_EXECUTABLE_PATH) {
      console.log(JSON.stringify({success:false,checks:[{id:"launch.launch",status:"fail",message:"Cannot start"}]}));
      process.exit(1);
    }
    ${f.script(browser)}
  `,
  );
  const fallback = await discover();
  expect(fallback.ready).toBe(true);
  expect(fallback.browserExecutable).toBeUndefined();

  const explicit = await discoverAgentTool(agentToolSpec(browser), {
    ...probe,
    env: { ...env, AGENT_BROWSER_EXECUTABLE_PATH: chrome },
  });

  expect(explicit.ready).toBe(false);
  expect(explicit.detail).toContain("Cannot start");
});

test("remote Desktop reports focus and covered windows only for safe failures and never returns native diagnostics", async () => {
  const f = await remoteDesktopFixture();
  const press = f.call("desktop_press", { app: "Editor", combo: "enter" });
  const capture = f.call("desktop_screenshot", { app: "Editor" });

  const refuse = (command: string, details: JsonObject, delivery = "not_delivered") => {
    const error = {
      code: command === "press" ? "STALE_REF" : "ACTION_FAILED",
      message: "private application detail",
      disposition: { delivery, retry: "safe" },
      details,
    };

    writeFileSync(join(f.dir, "desktop_" + command + ".json"), JSON.stringify({ ok: false, command, error }));
  };

  try {
    const focus = { cause: "exact_window_focus_unconfirmed", physical_delivery_started: false };
    refuse("press", focus);
    expect(await f.run(press)).toMatchObject({ desktopError: desktopError.focus, text: "", mimeType: "" });
    refuse("press", focus, "delivery_uncertain");
    expect((await f.run(press)).desktopError).toBe(desktopError.uncertain);
    refuse("press", { ...focus, physical_delivery_started: true });
    expect((await f.run(press)).desktopError).toBe(desktopError.uncertain);
    refuse("screenshot", { reason: "covered" });
    expect((await f.run(capture)).desktopError).toBe(desktopError.covered);

    const png = await sharp({ create: { width: 3, height: 2, channels: 3, background: "blue" } })
      .png()
      .toBuffer();

    const data = { format: "png", width: 3, height: 2, data: png.toString("base64") };
    const file = join(f.dir, "desktop_screenshot.json");
    writeFileSync(file, JSON.stringify({ ok: true, command: "screenshot", data }));
    const image = await f.run(capture);
    expect(image.mimeType).toBe("image/png");
    expect(image.data.length).toBeGreaterThan(0);
    data.width = 4;
    writeFileSync(file, JSON.stringify({ ok: true, command: "screenshot", data }));
    expect((await f.run(capture)).desktopError).toBe(desktopError.image);

    const status = {
      platform: "macos",
      version: "1.3.1",
      supported_surfaces: ["window"],
      permissions: { accessibility: { state: "granted", detail: "private detail" } },
      state_root: "private directory",
      session_id: "private session",
    };

    writeFileSync(join(f.dir, "desktop_status.json"), JSON.stringify({ ok: true, command: "status", data: status }));
    const info = await f.run(f.call("desktop_status", {}));
    expect(info.text).toContain("granted");
    expect(info.text).not.toContain("private");
  } finally {
    await f.close();
  }
});
