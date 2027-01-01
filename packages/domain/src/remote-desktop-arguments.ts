import { Schema } from "effect";

const optional = Schema.optionalKey;
const flag = optional(Schema.Boolean);
const integer = (minimum: number, maximum: number) => Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const number = (minimum: number, maximum: number) => Schema.Finite.check(Schema.isBetween({ minimum, maximum }));
const choice = (...values: string[]) => Schema.Literals(values);

const text = Schema.String.check(
  Schema.isMaxLength(16_384),
  Schema.isPattern(/^[\t\r\n\P{Cc}]*$/u),
  Schema.makeFilter((s) => s.isWellFormed()),
);

// The native type action limits its payload in UTF-8 bytes.
const typedText = text.check(Schema.makeFilter((s) => new TextEncoder().encode(s).byteLength <= 10_000));

// These fields can appear on the approval card. Only an app name or bundle ID can reach launch.
const app = Schema.String.check(
  Schema.isPattern(/^[\p{L}\p{N}][\p{L}\p{N}\p{M} ._()'+&-]{0,254}$/u),
  Schema.makeFilter((s) => s === s.trim() && !/ -\S/u.test(s)),
);

const windowId = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,255}$/));
const ref = Schema.String.check(Schema.isPattern(/^@[a-zA-Z0-9_-]{3,64}:e[1-9][0-9]{0,9}$/));
const title = text.check(Schema.isMinLength(1), Schema.isMaxLength(4096));
const timeout = optional(integer(0, 30_000));
const inventory = { app: optional(app), timeout_ms: timeout };
const windowScope = { app: optional(app), window_id: optional(windowId) };
const control = { ref_id: ref, timeout_ms: timeout };

const systemSurfaces = [
  "start-menu",
  "taskbar",
  "system-tray",
  "system-tray-overflow",
  "action-center",
  "quick-settings",
  "dock",
  "menu-bar-extras",
];

const observation = {
  ...windowScope,
  root: optional(ref),
  timeout_ms: timeout,
  surface: optional(
    choice(
      "window",
      "focused",
      "menu",
      "menubar",
      "sheet",
      "popover",
      "alert",
      "desktop",
      "toolbar",
      "notification-center",
      "spotlight",
      ...systemSurfaces,
    ),
  ),
};

const coordinate = number(-100_000, 100_000);

const xy = Schema.String.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^ *-?\d+(?:\.\d+)? *, *-?\d+(?:\.\d+)? *$/),
  Schema.makeFilter((point) => point.split(",").every((n) => Math.abs(Number(n)) <= 100_000)),
);

const modifiers = optional(
  Schema.Array(choice("shift", "meta", "ctrl", "alt", "cmd", "command", "super", "win", "control", "option")).check(
    Schema.isMaxLength(4),
  ),
);

const wheel = optional(number(-1000, 1000));
const size = number(1, 32_768);
const index = integer(1, 10_000);
const notification = { index, expected_app: optional(app), expected_title: optional(title) };

// Allowlist for the pinned Desktop MCP. No global flags, files, trace, sessions, sandboxes,
// batches, elevation, forced shortcuts or launch arguments. Stateless Desktop rejects input holds.
export const remoteDesktopArguments = {
  desktop_list_apps: inventory,
  desktop_list_windows: inventory,
  desktop_list_displays: {},
  desktop_list_surfaces: { app: optional(app) },
  desktop_open_system_surface: { surface: choice(...systemSurfaces) },
  desktop_snapshot: {
    ...observation,
    max_depth: optional(integer(0, 255)),
    include_bounds: flag,
    interactive_only: flag,
    compact: flag,
    skeleton: flag,
    force_electron_a11y: flag,
  },
  desktop_screenshot: { ...windowScope, screen: optional(integer(0, 255)) },
  desktop_find: {
    ...observation,
    role: optional(title),
    name: optional(text),
    value: optional(text),
    text: optional(text),
    description: optional(text),
    native_id: optional(title),
    exact: flag,
    states: optional(
      Schema.Array(Schema.String.check(Schema.isPattern(/^[\w-]{1,64}(?:=(?:true|false|1|0))?$/))).check(
        Schema.isMaxLength(32),
      ),
    ),
    count: flag,
    first: flag,
    last: flag,
    nth: optional(integer(0, 100_000)),
    limit: optional(integer(0, 10_000)),
  },
  desktop_get: { ref_id: ref, property: optional(choice("text", "value", "title", "bounds", "role", "states")) },
  desktop_is: {
    ref_id: ref,
    property: optional(choice("visible", "enabled", "checked", "focused", "expanded", "selected")),
  },
  desktop_click: control,
  desktop_double_click: control,
  desktop_triple_click: control,
  desktop_right_click: control,
  desktop_type: { ...control, text: typedText, interval_ms: optional(integer(1, 2000)) },
  desktop_set_value: { ...control, value: text },
  desktop_clear: control,
  desktop_focus: control,
  desktop_select: { ...control, value: text },
  desktop_toggle: control,
  desktop_check: control,
  desktop_uncheck: control,
  desktop_expand: control,
  desktop_collapse: control,
  desktop_scroll: {
    ...control,
    direction: optional(choice("up", "down", "left", "right")),
    amount: optional(integer(1, 1000)),
  },
  desktop_scroll_to: control,
  desktop_press: { ...windowScope, combo: text.check(Schema.isPattern(/^(?![-\s])[^\p{Cc}]{1,128}$/u)) },
  desktop_hover: { ref_id: optional(ref), xy: optional(xy), timeout_ms: timeout },
  desktop_drag: {
    from: optional(ref),
    from_xy: optional(xy),
    to: optional(ref),
    to_xy: optional(xy),
    duration: optional(integer(0, 10_000)),
    drop_delay: optional(integer(0, 10_000)),
    timeout_ms: timeout,
  },
  desktop_mouse_move: { xy },
  desktop_mouse_click: {
    xy,
    button: optional(choice("left", "right", "middle")),
    modifiers,
    count: optional(integer(1, 3)),
  },
  desktop_mouse_wheel: { x: coordinate, y: coordinate, dx: wheel, dy: wheel, modifiers },
  desktop_launch: { app, timeout, activate: flag },
  desktop_close_app: { app },
  desktop_focus_window: { ...windowScope, title: optional(title) },
  desktop_resize_window: { ...windowScope, width: size, height: size },
  desktop_move_window: { ...windowScope, x: coordinate, y: coordinate },
  desktop_minimize: windowScope,
  desktop_maximize: windowScope,
  desktop_restore: windowScope,
  desktop_list_notifications: { app: optional(app), text: optional(text), limit: optional(index) },
  desktop_dismiss_notification: { ...notification, app: optional(app) },
  desktop_dismiss_all_notifications: { app },
  desktop_notification_action: { ...notification, action: title },
  // The pinned adapter defaults to plain text. Auto and image modes can write temporary files.
  desktop_clipboard_get: { format: optional(Schema.Literal("text")) },
  desktop_clipboard_set: { text },
  desktop_clipboard_clear: {},
  desktop_wait: {
    ...windowScope,
    timeout,
    ms: timeout,
    element: optional(ref),
    window: optional(title),
    text: optional(title),
    menu: flag,
    menu_closed: flag,
    notification: flag,
    event: optional(
      choice(
        "window-opened",
        "window-closed",
        "focus-changed",
        "app-launched",
        "app-terminated",
        "surface-appeared",
        "surface-dismissed",
      ),
    ),
    predicate: optional(choice("exists", "enabled", "visible", "actionable", "value")),
    value: optional(text),
    action: optional(choice("click", "type", "set-value", "clear")),
    count: optional(integer(0, 100_000)),
  },
  desktop_permissions: {},
  desktop_status: {},
  desktop_version: {},
  desktop_session_state: { wait_ms: timeout },
  desktop_background: {
    action: choice("windows", "snapshot", "click", "set_value"),
    app: Schema.String.check(Schema.isPattern(/^[\p{L}\p{N}][\p{L}\p{N} ._()+-]{0,127}$/u)),
    window_id: optional(Schema.String.check(Schema.isPattern(/^w-[1-9][0-9]{0,9}$/))),
    ref_id: optional(ref),
    value: optional(text.check(Schema.isMaxLength(10_000))),
  },
} satisfies Record<string, Schema.Struct.Fields>;
