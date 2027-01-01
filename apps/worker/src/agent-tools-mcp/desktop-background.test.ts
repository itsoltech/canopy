import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { AgentTool, AgentToolResultSchema, type AgentToolCall, ThreadSpecSchema } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { parseObject, str, type JsonObject, type JsonValue } from "@canopy/domain/json";
import { DesktopCursors } from "../agent-tools/desktop-cursor.ts";
import { DesktopPointerPresentation } from "../agent-tools/desktop-pointer.ts";
import { AgentToolLifecycle } from "../agent-tools/lifecycle.ts";
import type { MacSessionState } from "../agent-tools/mac-session.ts";
import { automationMcp } from "../providers/local-automation.ts";

const temporary = tempDirs();
const app = "Editor";
const window_id = "w-41";
const ref_id = "@snap01:e4";
const owner = { pid: 56, process_instance: "macos-proc-v1:56:41" };
const application = { ...owner, presentation: "foreground", name: app, bundle_id: "test.editor" };
const target = { ...owner, app_name: app, id: window_id, title: "Test", accessible: true };
const inaccessible = { ...target, title: "Private window title", accessible: false };
const observed = { app, window: { id: window_id }, snapshot_id: "snap01", tree: { role: "window" } };

const listWindows = { app, action: "windows" };
const snapshot = { app, window_id, action: "snapshot" };
const click = { app, window_id, action: "click", ref_id };
const listDesktopWindows = { name: "desktop_list_windows", arguments: { app } };
const snapshotDesktop = { name: "desktop_snapshot", arguments: { app, window_id } };
const unlockedApproval = "desktop-background-approved-v1";
const lockedApproval = "desktop-background-locked-approved-v1";

interface SessionFixture {
  turn: string;
  session: MacSessionState;
  reply: string;
  linked: boolean;
  denied: boolean;
  onAuthorize?: () => void;
  onPrepare?: (name: string) => void;
}

async function fixture(headed = false, defaultApp = "") {
  const dir = temporary("canopy-background-");
  const calls: AgentToolCall[] = [];

  const state: SessionFixture = {
    turn: "turn",
    session: "locked",
    reply: lockedApproval,
    linked: true,
    denied: false,
  };

  const cursors = new DesktopCursors(new DesktopPointerPresentation(dir), () => state.session);
  const lifecycle = new AgentToolLifecycle();

  const spec = create(ThreadSpecSchema, {
    threadId: "thread",
    localMcpTools: [AgentTool.DESKTOP],
    agentToolDefaults: { desktop: { allowPhysicalInput: headed, app: defaultApp } },
  });

  const bridge = automationMcp(
    {
      localMcpServers: () => [
        {
          name: "agent_desktop",
          command: process.execPath,
          args: [
            join(import.meta.dir, "../agent-tools/desktop-cursor-fixture.test-support.ts"),
            dir,
            "--record-background",
            "--session",
            spec.threadId,
            ...(headed ? ["--headed"] : []),
            "mcp",
          ],
          scope: {
            tool: AgentTool.DESKTOP,
            session: spec.threadId,
            ...(spec.agentToolDefaults && { defaults: spec.agentToolDefaults }),
          },
          configure: () => {
            const config = cursors.configure(spec.threadId, { HOME: dir }, headed, lifecycle);

            return {
              ...config,
              prepare: async (name, signal) => {
                await config.prepare?.(name, signal);
                state.onPrepare?.(name);
              },
            };
          },
        },
      ],
      callTool: async (call, _signal, admitted) => {
        calls.push(call);
        state.onAuthorize?.();
        admitted?.(
          () => {},
          () => state.linked,
        );

        return create(AgentToolResultSchema, { callId: call.callId, content: state.reply, isError: state.denied });
      },
    },
    spec,
    () => state.turn,
  );

  const endpoint = bridge?.servers[0];

  if (!bridge || !endpoint) throw new Error("Missing Desktop bridge");
  const client = new Client({ name: "Background fixture", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(endpoint.url), { requestInit: { headers: endpoint.headers } }),
  );

  const reply = (command: string, data: JsonValue) =>
    writeFileSync(
      join(dir, "desktop_" + command.replaceAll("-", "_") + ".json"),
      JSON.stringify({ ok: true, command, data }),
    );

  reply("list-apps", { apps: [application] });
  reply("list-windows", [target, { ...target, id: "w-42", pid: 57, title: "Other process" }]);
  reply("snapshot", observed);
  reply("click", {});
  reply("set-value", {});
  reply("get", {});
  const refs = join(dir, ".agent-desktop", "sessions", spec.threadId, "snapshots", "snap01");
  mkdirSync(refs, { recursive: true, mode: 0o700 });

  const reference = (id: string, role = "button") =>
    writeFileSync(
      join(refs, "refmap.json"),
      JSON.stringify({
        inner: {
          "@e4": {
            ...owner,
            role,
            source_app: app,
            source_window_id: id,
            source_surface: "window",
            name: "Private label",
            value: "Private value",
            source_window_title: "Private title",
          },
        },
      }),
      { mode: 0o600 },
    );

  reference(window_id);
  const log = join(dir, "background-calls");

  return {
    client,
    releaseIdle: () => bridge.releaseIdle(),
    dir,
    calls,
    inputs: () =>
      calls.map((call) => {
        const request = parseObject(call.argumentsJson);
        expect(request).toMatchObject({ name: "desktop_background", tool: AgentTool.DESKTOP });

        return parseObject(str(request["arguments"]));
      }),
    state,
    reply,
    reference,
    run: (args: JsonObject) => client.callTool({ name: "desktop_background", arguments: args }),
    events: () =>
      existsSync(log)
        ? readFileSync(log, "utf8")
            .trim()
            .split("\n")
            .map((line) => JSON.parse(line))
        : [],
    async close() {
      await client.close();
      await bridge.close();
      cursors.close();
    },
  };
}

const menuDenied = {
  ok: false,
  command: "click",
  error: {
    code: "POLICY_DENIED",
    details: { check: "foreground", effect: "focus_steal", foreground_effect: true, kind: "shows_menu" },
    disposition: { delivery: "not_delivered", retry: "safe" },
    recovery: {
      retryable: true,
      requires_fresh_snapshot: false,
      strategy: "request_explicit_policy_then_retry_original",
    },
  },
};

test("a Mac can open a menu in the foreground once and starts the next click in the background", async () => {
  const f = await fixture(true);
  const action = { name: "desktop_click", arguments: { ref_id } };
  const delivered = { ok: true, command: "click", data: { disposition: { delivery: "delivered_unverified" } } };

  try {
    f.state.session = "on_console";
    f.state.reply = "allowed";
    f.reference(window_id, "combobox");
    writeFileSync(join(f.dir, "desktop_click.json"), JSON.stringify(menuDenied));
    writeFileSync(join(f.dir, "desktop_click.headed.json"), JSON.stringify(delivered));
    expect(await f.client.callTool(action)).toMatchObject({ isError: false, structuredContent: delivered });

    expect(await f.client.callTool(snapshotDesktop)).toMatchObject({
      structuredContent: { data: observed },
    });
    f.reply("click", { disposition: { delivery: "delivered_verified" } });
    expect(await f.client.callTool(action)).toMatchObject({
      structuredContent: { data: { disposition: { delivery: "delivered_verified" } } },
    });
    expect(f.events().filter((event) => ["desktop_click", "desktop_snapshot"].includes(event.name))).toEqual([
      { name: "desktop_click", args: { ref_id }, headed: false },
      { name: "desktop_click", args: { ref_id }, headed: true },
      { name: "desktop_snapshot", args: { app, window_id }, headed: false },
      { name: "desktop_click", args: { ref_id }, headed: false },
    ]);
    expect(f.calls.map((call) => parseObject(call.argumentsJson)["name"])).toEqual([
      "desktop_click",
      "desktop_snapshot",
      "desktop_click",
    ]);
  } finally {
    await f.close();
  }
});

test("Desktop never sends a physical key if the gateway disconnects during preparation after idle", async () => {
  const f = await fixture(true);
  const press = { name: "desktop_press", arguments: { combo: "ctrl+o" } };

  try {
    f.state.session = "on_console";
    f.state.reply = "allowed";
    f.reply("press", {});
    await f.client.listTools();
    f.releaseIdle();
    f.state.onPrepare = (name) => {
      if (name === press.name) f.state.linked = false;
    };

    expect(await f.client.callTool(press)).toMatchObject({
      isError: true,
      content: [{ type: "text", text: "The automation authorization ended. Check the current turn." }],
    });
    expect(f.state.linked).toBe(false);
    expect(f.events()).toEqual([]);

    delete f.state.onPrepare;
    f.state.linked = true;
    expect((await f.client.callTool(press)).isError).toBe(false);
    expect(f.events()).toEqual([{ name: press.name, args: press.arguments, headed: true }]);
    expect(f.calls.map((call) => parseObject(call.argumentsJson)["name"])).toEqual([press.name, press.name]);
  } finally {
    await f.close();
  }
});

test("Mac foreground fallback requires safe non-delivery and a live, unlocked turn at dispatch", async () => {
  const f = await fixture(true);
  const action = { name: "desktop_click", arguments: { ref_id } };

  try {
    f.state.session = "on_console";
    const { error } = menuDenied;

    const cases = [
      { ...error, disposition: { delivery: "delivery_uncertain", retry: "unsafe" } },
      { ...error, disposition: { delivery: "not_delivered", retry: "unsafe" } },
      { ...error, details: { effect: "clipboard_write" } },
      { ...error, recovery: { ...error.recovery, requires_fresh_snapshot: true } },
    ];

    for (const refusal of cases) {
      writeFileSync(join(f.dir, "desktop_click.json"), JSON.stringify({ ...menuDenied, error: refusal }));
      expect(await f.client.callTool(action)).toMatchObject({ isError: true, structuredContent: { error: refusal } });
    }

    writeFileSync(join(f.dir, "desktop_click.json"), JSON.stringify(menuDenied));

    for (const change of [{ linked: false }, { session: "locked" }, { turn: "replacement" }]) {
      f.state.session = "on_console";
      f.state.linked = true;
      let attempts = 0;
      f.state.onPrepare = (name) => {
        if (name === "desktop_click" && ++attempts === 2) Object.assign(f.state, change);
      };

      expect(await f.client.callTool(action)).toMatchObject({ isError: true, structuredContent: menuDenied });
      expect(attempts).toBe(2);
    }

    const clicks = f.events().filter((event) => event.name === action.name);
    expect(clicks).toHaveLength(cases.length + 3);
    expect(clicks.some((event) => event.headed)).toBe(false);
  } finally {
    await f.close();
  }
});

test("background errors give one consistent next step without replaying the authorized action", async () => {
  for (const { headed, locked } of [
    { headed: true, locked: false },
    { headed: true, locked: true },
    { headed: false, locked: false },
  ]) {
    const f = await fixture(headed);

    try {
      f.state.session = locked ? "locked" : "on_console";
      f.state.reply = locked ? lockedApproval : unlockedApproval;

      for (const action of ["click", "set_value"]) {
        const tool = "desktop_" + action;
        const command = action.replace("_", "-");

        const native = {
          ...menuDenied,
          version: "2.7",
          command,
          error: { ...menuDenied.error, message: "Foreground required", suggestion: "Use --headed" },
        };

        writeFileSync(join(f.dir, tool + ".json"), JSON.stringify(native));
        f.reference(window_id, action === "click" ? "combobox" : "textfield");
        await f.run(snapshot);
        const result = await f.run({ ...click, action, ...(action === "set_value" && { value: "private input" }) });
        expect(result.isError).toBe(true);

        const expected = locked ? "desktop_session_state" : headed ? tool : "Physical input is off";

        expect(result.content).toEqual([{ type: "text", text: JSON.stringify(result.structuredContent) }]);
        expect(JSON.stringify(result.structuredContent).slice(0, 120)).toContain(expected);
        expect(JSON.stringify(result)).not.toMatch(/--headed|retry_original|private input/);

        if (locked || !headed) expect(JSON.stringify(result)).not.toContain(tool);
        expect(result.structuredContent).toMatchObject({
          ok: false,
          command,
          error: {
            code: "POLICY_DENIED",
            disposition: menuDenied.error.disposition,
            suggestion: expect.stringContaining(expected),
          },
        });
      }

      if (!headed) {
        f.state.reply = "allowed";
        expect((await f.client.callTool({ name: "desktop_click", arguments: { ref_id } })).isError).toBe(true);
      }

      expect(f.events().filter((event) => ["desktop_click", "desktop_set_value"].includes(event.name))).toEqual([
        { name: "desktop_click", args: { ref_id }, headed: false },
        { name: "desktop_set_value", args: { ref_id, value: "private input" }, headed: false },
        ...(headed ? [] : [{ name: "desktop_click", args: { ref_id }, headed: false }]),
      ]);
    } finally {
      await f.close();
    }
  }
});

test("a background click cannot suggest physical input after an uncertain or mismatched refusal", async () => {
  const f = await fixture(true);

  try {
    f.state.session = "on_console";
    f.state.reply = unlockedApproval;

    for (const native of [
      { ...menuDenied, command: "set-value" },
      { ...menuDenied, error: { ...menuDenied.error, disposition: { delivery: "unknown", retry: "unsafe" } } },
    ]) {
      writeFileSync(join(f.dir, "desktop_click.json"), JSON.stringify(native));
      await f.run(snapshot);
      expect(await f.run(click)).toMatchObject({ isError: true, structuredContent: native });
    }

    expect(
      f
        .events()
        .filter((event) => event.name === "desktop_click")
        .map((event) => event.headed),
    ).toEqual([false, false]);
  } finally {
    await f.close();
  }
});

function missingAction(command: "click" | "type", visibility = "pass") {
  const checks = [
    { check: "visible", status: visibility },
    { check: "enabled", status: "pass" },
    command === "click"
      ? { check: "stable", status: "pass", stability: { samples: 1, span_ms: 0 } }
      : { check: "editable", status: "pass" },
    { check: "supported_action", status: "fail" },
    { check: "policy", status: "pass" },
  ];

  return {
    version: "2.7",
    ok: false,
    command,
    error: { ...menuDenied.error, message: "Target is not actionable", details: { actionable: false, checks } },
  };
}

const inertScroll = {
  version: "2.7",
  ok: false,
  command: "scroll",
  error: {
    code: "ACTION_NOT_SUPPORTED",
    message: "No scroll mechanism moved the content",
    details: { kind: "scroll_advertised_but_inert" },
    disposition: menuDenied.error.disposition,
  },
};

test("an isolated accessibility failure can use the same authorized Mac ref in the foreground once", async () => {
  const f = await fixture(true);

  try {
    f.state.session = "on_console";
    f.state.reply = "allowed";

    for (const [native, args] of [
      [missingAction("click"), { ref_id }],
      [missingAction("type"), { ref_id, text: "Sample" }],
      [inertScroll, { ref_id, direction: "down", amount: 2 }],
    ] as const) {
      const name = "desktop_" + native.command;

      const delivered = {
        ok: true,
        command: native.command,
        data: { disposition: { delivery: "delivered_unverified" } },
      };

      writeFileSync(join(f.dir, name + ".json"), JSON.stringify(native));
      writeFileSync(join(f.dir, name + ".headed.json"), JSON.stringify(delivered));
      expect(await f.client.callTool({ name, arguments: args })).toMatchObject({
        isError: false,
        structuredContent: delivered,
      });
      expect(f.events().filter((event) => event.name === name)).toEqual([
        { name, args, headed: false },
        { name, args, headed: true },
      ]);
    }

    expect(f.calls).toHaveLength(3);
  } finally {
    await f.close();
  }
});

test("a second scroll failure, conflicting checks and partial input never cause extra dispatch", async () => {
  const f = await fixture(true);

  try {
    f.state.session = "on_console";
    f.state.reply = "allowed";
    const mixed = missingAction("click", "fail");
    const typed = missingAction("type");
    const { error } = inertScroll;

    const cases = [
      mixed,
      { ...typed, error: { ...typed.error, details: { ...typed.error.details, typed_keystrokes: 1 } } },
      { ...inertScroll, error: { ...error, details: { ...error.details, completed_steps: 1 } } },
      { ...inertScroll, error: { ...error, disposition: { delivery: "delivered_unverified", retry: "unsafe" } } },
      {
        ...inertScroll,
        error: { ...error, recovery: { ...menuDenied.error.recovery, requires_fresh_snapshot: true } },
      },
      { ...inertScroll, error: { ...error, details: { kind: "scroll_content_unmoved" } } },
    ];

    for (const native of cases) {
      const name = "desktop_" + native.command;

      writeFileSync(join(f.dir, name + ".json"), JSON.stringify(native));
      expect(await f.client.callTool({ name, arguments: { ref_id } })).toMatchObject({
        isError: true,
        structuredContent: native,
      });
    }

    expect(f.events().some((event) => event.headed)).toBe(false);
    writeFileSync(join(f.dir, "desktop_scroll.json"), JSON.stringify(inertScroll));
    const repeated = await f.client.callTool({ name: "desktop_scroll", arguments: { ref_id } });
    expect(repeated).toMatchObject({
      isError: true,
      structuredContent: { error: { suggestion: expect.stringContaining("desktop_scroll_to") } },
    });
    expect(f.events().filter((event) => event.headed)).toEqual([
      { name: "desktop_scroll", args: { ref_id }, headed: true },
    ]);
  } finally {
    await f.close();
  }
});

test("a locked Mac uses only the approved app and headless Accessibility even in a physical-input thread", async () => {
  const f = await fixture(true);

  try {
    expect((await f.client.listTools()).tools.map((tool) => tool.name)).toContain("desktop_background");
    f.reply("list-apps", {
      apps: [
        { name: "Editor Helper", pid: 57, process_instance: "macos-proc-v1:57:42" },
        application,
        {
          ...application,
          name: "Editor Beta",
          pid: 58,
          process_instance: "macos-proc-v1:58:43",
          bundle_id: "test.beta",
        },
      ],
    });
    expect(await f.client.callTool(listDesktopWindows)).toMatchObject({
      structuredContent: { windows: [{ window_id, title: "Test" }] },
    });
    expect(await f.client.callTool(snapshotDesktop)).toMatchObject({ structuredContent: { data: observed } });
    expect((await f.run(click)).isError).toBe(false);
    expect((await f.run(click)).isError).toBe(true);
    f.reference(window_id, "textfield");
    await f.run(snapshot);
    expect((await f.run({ ...click, action: "set_value", value: "Sample" })).isError).toBe(false);
    const events = f.events();
    expect(
      events.filter((event) => !["desktop_list_apps", "desktop_list_windows", "desktop_snapshot"].includes(event.name)),
    ).toEqual([
      { name: "desktop_click", args: { ref_id }, headed: false },
      { name: "desktop_set_value", args: { ref_id, value: "Sample" }, headed: false },
    ]);
    expect(events.some((event) => event.headed)).toBe(false);
    expect(new Set(f.calls.map((call) => call.callId)).size).toBe(5);
    expect(f.inputs()).toEqual([
      { app, action: "windows", locked: true },
      { ...snapshot, locked: true },
      { ...click, locked: true, controlRole: "button" },
      { ...snapshot, locked: true },
      { app, window_id, ref_id, action: "set_value", locked: true, controlRole: "textfield" },
    ]);
  } finally {
    await f.close();
  }
});

test("locked Desktop routing requires explicit exact read selectors and leaves other calls undispatched", async () => {
  const f = await fixture(true, "Default Editor");

  try {
    const cases: { name: string; arguments: JsonObject }[] = [
      { name: "desktop_list_windows", arguments: {} },
      { name: "desktop_list_windows", arguments: { app: "" } },
      { name: "desktop_list_windows", arguments: { app: "Ed*" } },
      { name: "desktop_list_windows", arguments: { app, window_id } },
      { name: "desktop_list_windows", arguments: { app, action: "windows" } },
      { name: "desktop_list_windows", arguments: { app, session: "thread" } },
      { name: "desktop_snapshot", arguments: { app } },
      { name: "desktop_snapshot", arguments: { window_id } },
      { name: "desktop_snapshot", arguments: { app, window_id: "w-editor" } },
      { name: "desktop_snapshot", arguments: { app, window_id, screen: null } },
      { name: "desktop_snapshot", arguments: { app, window_id, ref_id } },
      { name: "desktop_screenshot", arguments: { app, window_id } },
      { name: "desktop_click", arguments: { app, window_id, ref_id } },
      { name: "desktop_batch", arguments: { commands_json: '[{"command":"list-windows","args":{"app":"Editor"}}]' } },
    ];

    for (const call of cases)
      expect(await f.client.callTool(call)).toMatchObject({
        isError: true,
        structuredContent: { error: { kind: "locked", disposition: { delivery: "not_delivered" } } },
      });

    expect(f.calls.map((call) => parseObject(call.argumentsJson)["name"])).toEqual(cases.map((call) => call.name));
    expect(f.events()).toEqual([]);
  } finally {
    await f.close();
  }
});

test("a locked listing stops after one inaccessible result without disclosing titles or reading the app", async () => {
  const f = await fixture(true);

  try {
    f.reply("list-windows", [inaccessible]);
    const listing = await f.client.callTool(listDesktopWindows);
    expect(listing).toMatchObject({
      isError: true,
      structuredContent: { error: { kind: "locked_window_unavailable", disposition: { delivery: "not_delivered" } } },
    });
    expect(JSON.stringify(listing)).not.toContain(inaccessible.title);
    expect(listing).toMatchObject({
      content: [{ type: "text", text: expect.stringMatching(/desktop_session_state.*independent web steps/) }],
    });
    expect(f.events().map((event) => event.name)).toEqual(["desktop_list_apps", "desktop_list_windows"]);
    expect((await f.run(snapshot)).isError).toBe(true);
    expect((await f.run(click)).isError).toBe(true);
    expect(f.events().map((event) => event.name)).toEqual([
      "desktop_list_apps",
      "desktop_list_windows",
      "desktop_list_apps",
      "desktop_list_windows",
    ]);
    f.state.session = "on_console";
    f.state.reply = unlockedApproval;
    f.reply("list-windows", [target]);
    expect(await f.run(snapshot)).toMatchObject({ structuredContent: { data: observed } });
    expect(f.inputs().at(-1)).toEqual({ ...snapshot, locked: false });
  } finally {
    await f.close();
  }
});

test("losing window accessibility invalidates an earlier ordinary snapshot before input", async () => {
  const f = await fixture(true);

  try {
    expect((await f.run(snapshot)).isError).toBe(false);
    f.reply("list-windows", [inaccessible]);
    expect((await f.run(click)).isError).toBe(true);
    f.reply("list-windows", [target]);
    expect((await f.run(click)).isError).toBe(true);
    expect(f.events().map((event) => event.name)).not.toContain("desktop_click");
  } finally {
    await f.close();
  }
});

test("locked window listing reports empty, malformed and permission-denied native results", async () => {
  const f = await fixture();
  const nativeList = { ok: true, command: "list-windows" };

  try {
    const cases = [
      {
        kind: "window_owner_mismatch",
        envelope: { ...nativeList, data: [{ ...inaccessible, process_instance: "changed" }] },
      },
      {
        kind: "screen_locked",
        envelope: {
          ok: false,
          command: "list-windows",
          error: { code: "ACTION_FAILED", details: { kind: "screen_locked" }, platform_detail: inaccessible.title },
        },
      },
      {
        kind: "target_changed",
        envelope: { ok: false, command: "list-windows", error: { code: "WINDOW_NOT_FOUND", details: null } },
      },
      { kind: "empty_window_list", envelope: { ...nativeList, data: [] } },
      { kind: "invalid_window_list", envelope: { ...nativeList, data: { windows: [inaccessible] } } },
      {
        kind: "access_denied",
        envelope: {
          ok: false,
          command: "list-windows",
          error: {
            code: "PERM_DENIED",
            message: "Accessibility permission is required",
            platform_detail: "Could not read " + inaccessible.title,
            disposition: { delivery: "not_delivered", retry: "safe" },
          },
        },
      },
    ];

    for (const { kind, envelope } of cases) {
      writeFileSync(join(f.dir, "desktop_list_windows.json"), JSON.stringify(envelope));
      const start = f.events().length;
      const result = await f.run(listWindows);

      expect(result).toMatchObject({ isError: true, structuredContent: { error: { kind } } });
      expect(JSON.stringify(result)).not.toContain(inaccessible.title);
      expect(
        f
          .events()
          .slice(start)
          .map((event) => event.name),
      ).toEqual(["desktop_list_apps", "desktop_list_windows"]);
    }
  } finally {
    await f.close();
  }
});

test("locked desktop stops before listing windows if the exact app is ambiguous or unverified", async () => {
  const f = await fixture();

  try {
    const windows = { app, action: "windows" };
    const other = { name: app, pid: 57, process_instance: "macos-proc-v1:57:42" };

    const cases = [
      [{ apps: [{ ...application, name: "Editor Beta" }] }, "exact name"],
      [{ apps: [application, other] }, "Multiple apps"],
      [{ apps: [application], complete: false }, "incomplete"],
      [{ apps: [application], skipped: [{ field: "pid" }] }, "incomplete"],
      [{ apps: [application, {}] }, "could not list"],
      [{ apps: [other] }, "verify"],
      [{ apps: [{ ...application, presentation: "background" }] }, "verify"],
      [{ apps: [{ ...application, bundle_id: "com.apple.Terminal" }] }, "support"],
    ] as const;

    for (const [inventory, reason] of cases) {
      f.reply("list-apps", inventory);
      expect(await f.run(windows)).toMatchObject({
        isError: true,
        content: [{ type: "text", text: expect.stringContaining(reason) }],
      });
    }

    expect(f.events().map((event) => event.name)).toEqual(Array(cases.length).fill("desktop_list_apps"));
  } finally {
    await f.close();
  }
});

test("background input rejects untrusted metadata and approvals for a different lock state", async () => {
  const f = await fixture();

  try {
    await expect(f.run({ ...click, headed: true })).rejects.toThrow("arguments");
    await expect(f.run({ ...click, action: "press" })).rejects.toThrow("arguments");
    await expect(f.run({ ...snapshot, locked: false })).rejects.toThrow("arguments");
    await expect(f.run({ ...click, controlRole: "button" })).rejects.toThrow("arguments");

    for (const status of ["unknown", "off_console"] as const) {
      f.state.session = status;
      expect((await f.run(snapshot)).isError).toBe(true);
    }

    expect(f.calls).toHaveLength(0);
    f.state.session = "locked";
    f.state.reply = "allowed";
    await expect(f.run(snapshot)).rejects.toThrow("denied");
    f.state.reply = unlockedApproval;
    await expect(f.run(snapshot)).rejects.toThrow("denied");
    f.state.reply = lockedApproval;
    f.state.linked = false;
    await expect(f.run(snapshot)).rejects.toThrow("denied");
    f.state.linked = true;
    f.state.session = "on_console";
    await expect(f.run(snapshot)).rejects.toThrow("denied");
    expect(f.events()).toEqual([]);
    f.state.reply = unlockedApproval;
    f.reference(window_id, "privatelabel");
    expect((await f.run(snapshot)).isError).toBe(false);
    expect((await f.run(click)).isError).toBe(false);
    expect(f.inputs().slice(-2)).toEqual([
      { ...snapshot, locked: false },
      { ...click, locked: false },
    ]);
  } finally {
    await f.close();
  }
});

test("a Mac lock change during authorization or native preparation prevents dispatch", async () => {
  const f = await fixture(true);

  try {
    f.state.onAuthorize = () => {
      f.state.session = "on_console";
    };

    expect((await f.client.callTool(snapshotDesktop)).isError).toBe(true);
    f.state.reply = unlockedApproval;
    f.state.onAuthorize = () => {
      f.state.session = "locked";
    };

    expect((await f.run(snapshot)).isError).toBe(true);
    expect(f.inputs()).toEqual([
      { ...snapshot, locked: true },
      { ...snapshot, locked: false },
    ]);
    delete f.state.onAuthorize;
    f.state.reply = lockedApproval;
    f.state.onPrepare = () => {
      f.state.session = "on_console";
    };

    expect((await f.client.callTool(snapshotDesktop)).isError).toBe(true);
    expect(f.events()).toEqual([]);
    f.state.session = "locked";
    f.state.onPrepare = (name) => {
      if (name === "desktop_click") f.state.session = "on_console";
    };

    expect((await f.run(snapshot)).isError).toBe(false);
    expect((await f.run(click)).isError).toBe(true);
    expect(f.events().map((event) => event.name)).not.toContain("desktop_click");
  } finally {
    await f.close();
  }
});

test("an ordinary snapshot cannot dispatch or reroute if the Mac locks during native preparation", async () => {
  const f = await fixture(true);

  try {
    f.state.session = "on_console";
    f.state.reply = "allowed";
    f.state.onPrepare = (name) => {
      if (name === snapshotDesktop.name) f.state.session = "locked";
    };

    expect(await f.client.callTool(snapshotDesktop)).toMatchObject({
      isError: true,
      structuredContent: { error: { kind: "locked", disposition: { delivery: "not_delivered" } } },
    });
    expect(f.calls.map((call) => parseObject(call.argumentsJson)["name"])).toEqual(["desktop_snapshot"]);
    expect(f.events().map((event) => event.name)).not.toContain("desktop_snapshot");
  } finally {
    await f.close();
  }
});

test("only the exact locked-use refusal tells the agent how the owner can enable access", async () => {
  const f = await fixture();

  try {
    f.state.denied = true;
    f.state.reply = "Locked use is off. Enable Allow use while locked for this Mac in Agent Desktop.";
    await expect(f.client.callTool(snapshotDesktop)).rejects.toThrow(
      "Allow use while locked for this Mac in Agent Desktop. Tell the owner and do not retry.",
    );
    f.state.reply += " Other information";
    await expect(f.client.callTool(listDesktopWindows)).rejects.toThrow("Local automation denied");
    expect(f.inputs()).toEqual([
      { ...snapshot, locked: true },
      { ...listWindows, locked: true },
    ]);
    expect(f.events()).toEqual([]);
  } finally {
    await f.close();
  }
});

test("background actions reject stale refs, role changes, switched consoles and replaced windows", async () => {
  const f = await fixture();

  try {
    expect((await f.run(snapshot)).isError).toBe(false);
    f.reference("w-98");
    expect((await f.run(click)).isError).toBe(true);
    f.reference(window_id);
    await f.run(snapshot);
    f.state.onAuthorize = () => f.reference(window_id, "textfield");
    expect((await f.run(click)).isError).toBe(true);
    expect(f.inputs().at(-1)).toEqual({ ...click, locked: true, controlRole: "button" });
    delete f.state.onAuthorize;
    await f.run(snapshot);
    f.state.turn = "new-turn";
    expect((await f.run(click)).isError).toBe(true);
    await f.run(snapshot);
    f.state.session = "on_console";
    f.state.reply = unlockedApproval;
    expect((await f.run(click)).isError).toBe(true);
    await f.run(snapshot);
    f.reply("list-windows", [{ ...target, process_instance: "replaced" }]);
    expect((await f.run(click)).isError).toBe(true);
    expect(f.events().map((event) => event.name)).not.toContain("desktop_click");
  } finally {
    await f.close();
  }
});
