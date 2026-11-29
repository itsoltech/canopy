import { Schema } from "effect";

const optional = Schema.optionalKey;
const flag = optional(Schema.Boolean);

const integer = (minimum: number, maximum: number) => Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const number = (minimum: number, maximum: number) => Schema.Finite.check(Schema.isBetween({ minimum, maximum }));

const text = (max: number) =>
  Schema.String.check(
    Schema.isMaxLength(max),
    Schema.makeFilter((value) => !value.includes("\0")),
  );

const nonempty = (max: number) => text(max).check(Schema.isMinLength(1));
const choice = <T extends string[]>(...values: T) => Schema.Literals(values);

// Native open accepts an app, a URL or a file spec in the same positional slot.
const app = nonempty(255).check(
  Schema.isPattern(/^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u),
  Schema.makeFilter(
    (value) =>
      value === value.trim() &&
      (/^[A-Za-z][\w-]*(?:\.[A-Za-z][\w-]*){2,}$/.test(value) || !/\.(?:app|apk|aab|ipa|zip|tar|gz|tgz)$/i.test(value)),
  ),
);

const id = nonempty(512).check(Schema.makeFilter((value) => !/\p{Cc}/u.test(value)));

export const deviceSelectors = {
  platform: optional(choice("ios", "android", "apple")),
  device: optional(id.annotate({ description: "Device ID or name from devices." })),
  serial: optional(id),
  udid: optional(id),
};

export const acquireOptions = {
  boot: optional(Schema.Boolean.annotate({ description: "Allow starting a configured simulator or emulator." })),
  timeoutMs: optional(integer(1, 240_000)),
};

const format = {
  mcpOutputFormat: optional(choice("optimized", "json")),
  responseLevel: optional(choice("digest", "default", "full")),
};

const selector = nonempty(4096);
const inspect = { scope: optional(selector), depth: optional(integer(0, 100)), raw: flag };

const target = {
  ...inspect,
  ref: optional(nonempty(64).check(Schema.isPattern(/^@?e\d+$/))),
  selector: optional(selector),
  label: optional(nonempty(1024)),
};

const coordinate = number(0, 32_768);
const point = Schema.Struct({ x: coordinate, y: coordinate });
const position = { x: optional(coordinate), y: optional(coordinate) };
const timeout = optional(integer(1, 90_000));
const duration = optional(integer(0, 60_000));
const count = optional(integer(1, 50));
const settle = { settle: flag, settleQuietMs: optional(integer(1, 10_000)), timeoutMs: timeout };

const tap = {
  ...target,
  ...position,
  ...settle,
  doubleTap: flag,
  verify: flag,
  count,
  holdMs: duration,
  intervalMs: duration,
  jitterPx: optional(integer(0, 128)),
};

const inputText = text(16_384);
const direction = choice("up", "down", "left", "right");

export interface DeviceOperation {
  name: string;
  description: string;
  fields: Schema.Struct.Fields;
  batch: boolean;
}

function control(name: string, description: string, fields: Schema.Struct.Fields = {}, batch = true): DeviceOperation {
  return { name, description, fields: { ...format, ...fields }, batch };
}

const automaticSelection =
  "Without a reservation, Canopy may select a device on another worker. See devices for localhost guidance.";

/** This is the mobile portion of the pinned Device MCP command surface. Host, cloud and script tools have no entry. */
export const deviceControls = [
  control("apps", "List installed apps on the selected device.", {
    appsFilter: optional(choice("user-installed", "all")),
  }),
  control("appstate", "Read the foreground app or activity."),
  control("open", `Open an installed app by name, bundle ID or package. ${automaticSelection}`, {
    app: optional(app),
    activity: optional(nonempty(255).check(Schema.isPattern(/^\.?[A-Za-z][A-Za-z\d_.$]*$/))),
    foreground: flag,
    relaunch: flag,
    waitMs: duration,
    timeoutMs: timeout,
  }),
  control("close", "Close the app in this device session.", { app: optional(app), force: flag }, false),
  control("snapshot", "Read the accessibility tree and its element references.", {
    ...inspect,
    interactiveOnly: flag,
    forceFull: flag,
    observeOnly: flag,
    customActions: flag,
    timeoutMs: timeout,
  }),
  control("diff", "Compare the accessibility tree to its previous snapshot.", {
    ...inspect,
    kind: Schema.Literal("snapshot"),
    interactiveOnly: flag,
  }),
  control("find", "Find an element by its text, label, role or ID and apply an action.", {
    query: nonempty(4096),
    locator: optional(choice("any", "text", "label", "value", "role", "id")),
    action: optional(choice("click", "focus", "exists", "list", "getText", "getAttrs", "wait", "fill", "type")),
    value: optional(inputText),
    depth: inspect.depth,
    raw: flag,
    first: flag,
    last: flag,
    timeoutMs: timeout,
  }),
  control("get", "Read an element's text or attributes.", { ...target, format: choice("text", "attrs") }),
  control("is", "Check a UI predicate for the selected element.", {
    ...inspect,
    selector,
    predicate: choice("visible", "hidden", "exists", "absent", "editable", "selected", "focused", "text"),
    value: optional(inputText),
  }),
  control("click", "Tap a snapshot reference, selector or point.", {
    ...tap,
    button: optional(choice("primary", "secondary", "middle")),
  }),
  control("press", "Press an element or point on the device.", tap),
  control("hover", "Hover over an element or point.", { ...target, ...position, ...settle }),
  control("longpress", "Touch and hold an element or point.", {
    ...target,
    ...position,
    ...settle,
    durationMs: duration,
  }),
  control("fill", "Replace an input's text. Pass an empty string to clear it.", {
    ...target,
    ...position,
    ...settle,
    text: inputText,
    delayMs: duration,
    verify: flag,
  }),
  control("focus", "Move input focus to a screen coordinate.", { x: coordinate, y: coordinate }),
  control("type", "Append text to the focused input.", { text: inputText, delayMs: duration }),
  control("wait", "Wait for text, a reference, a selector, a stable view or an elapsed duration.", {
    ...inspect,
    kind: optional(choice("duration", "text", "ref", "selector", "absent", "stable")),
    ref: target.ref,
    text: optional(inputText),
    selector: optional(selector),
    absent: optional(selector),
    stable: flag,
    durationMs: duration,
    quietMs: duration,
    timeoutMs: timeout,
  }),
  control("scroll", "Scroll the view in a direction or until an element appears.", {
    ...settle,
    direction: choice("up", "down", "left", "right", "top", "bottom"),
    amount: optional(number(0, 1)),
    durationMs: duration,
    pixels: optional(integer(1, 32_768)),
    maxPasses: optional(integer(1, 50)),
    until: optional(selector),
  }),
  control("swipe", "Swipe between two screen points.", {
    from: point,
    to: point,
    count,
    pattern: optional(choice("one-way", "ping-pong")),
    pauseMs: duration,
  }),
  control("gesture", "Perform a structured touch gesture on the device.", {
    kind: choice("pan", "fling", "swipe", "pinch", "rotate", "transform", "tap", "drag"),
    origin: optional(point),
    delta: optional(Schema.Struct({ x: number(-32_768, 32_768), y: number(-32_768, 32_768) })),
    points: optional(Schema.Array(point).check(Schema.isMinLength(1), Schema.isMaxLength(5))),
    direction: optional(direction),
    distance: optional(coordinate),
    durationMs: duration,
    count,
    pauseMs: duration,
    scale: optional(number(0.01, 100)),
    degrees: optional(number(-360, 360)),
    pointerCount: optional(integer(1, 5)),
    preset: optional(choice("left", "right", "left-edge", "right-edge")),
    source: optional(selector),
    destination: optional(selector),
    holdMs: duration,
    moveMs: duration,
    sourceHoldMs: duration,
    destinationHoldMs: duration,
  }),
  control("back", "Navigate back.", { ...settle, mode: optional(choice("in-app", "system")) }),
  control("home", "Go to the device home screen."),
  control("hardware_button", "Operate a hardware button on the selected device.", {
    button: choice(
      "volume-up",
      "volume-down",
      "power",
      "mute",
      "sleep",
      "wake",
      "media-play-pause",
      "media-next",
      "media-previous",
      "media-rewind",
      "media-fast-forward",
    ),
  }),
  control("app_switcher", "Open the device app switcher."),
  control("keyboard", "Inspect or operate the on-screen keyboard.", {
    action: optional(choice("status", "dismiss", "enter", "return")),
  }),
  control("alert", "Inspect, wait for or respond to a device alert.", {
    action: optional(choice("get", "accept", "dismiss", "wait")),
    timeoutMs: timeout,
  }),
  control("orientation", "Change the device orientation.", {
    orientation: choice("portrait", "portrait-upside-down", "landscape-left", "landscape-right", "auto"),
  }),
  control("uninstall", "Remove an installed app from this device.", { app }),
];

// Only the sending worker resolves this path. Its artifact reader also enforces the pinned thread roots.
const appPath = nonempty(4096)
  .check(
    Schema.makeFilter((value) => {
      const path = value.replaceAll("\\", "/");
      const local = path.replace(/^[A-Za-z]:\//, "/");

      return (
        !/^[@~]|^\/\//.test(path) &&
        !local.includes(":") &&
        !/\p{Cc}/u.test(path) &&
        !local.split("/").includes("..") &&
        /[^/]\.(?:apk|aab|ipa|app\/?)$/i.test(local)
      );
    }),
  )
  .annotate({ description: "APK, AAB, IPA or .app directory in this thread's workspace or attachments." });

const handle = nonempty(64).check(Schema.isPattern(/^canopy-artifact:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i));

/** The destination validates an opaque capability before its artifact handler resolves a private local path. */
export function deviceArtifactOperations(executor: boolean): DeviceOperation[] {
  const build = executor ? handle : appPath;

  return [
    control(
      "install",
      `Install a build from the thread's workspace or attachments. ${automaticSelection}`,
      { appPath: build, app: optional(app) },
      false,
    ),
    control(
      "reinstall",
      `Reinstall an app using the indicated build. ${automaticSelection}`,
      { appPath: build, app },
      false,
    ),
    control(
      "screenshot",
      "Capture the selected device. Canopy returns the image in the thread's attachments.",
      {
        ...(executor && { path: handle }),
        captureBackend: optional(Schema.Literal("runner")),
        cropOn: optional(selector),
        pixelDensity: optional(number(0.1, 4)),
        stabilize: flag,
        overlayRefs: flag,
        normalizeStatusBar: flag,
        scale: optional(number(0.1, 4)),
        screenMask: optional(Schema.Literal("black")),
      },
      false,
    ),
    control(
      "record",
      "Start recording the device or stop and receive the video in the thread's attachments.",
      {
        ...(executor && { path: optional(handle) }),
        action: choice("start", "stop"),
        fps: optional(integer(1, 120)),
        hideTouches: flag,
        quality: optional(choice("medium", "high")),
        recordingScope: optional(choice("app", "device", "system")),
      },
      false,
    ),
  ];
}
