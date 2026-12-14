export type BindingContext = "global" | "views" | "thread" | "composer" | "selection" | "models" | "workspace" | "file";

export type BindingGroup = "Navigation" | "Threads" | "Composer" | "Messages" | "Models" | "Appearance" | "Settings";

export interface BindingDefinition {
  id: string;
  title: string;
  group: BindingGroup;
  context: BindingContext;
  when: string;
  defaults: readonly string[];
  desktopDefaults?: readonly string[];
}

const define = (
  id: string,
  title: string,
  group: BindingGroup,
  context: BindingContext,
  when: string,
  defaults: string[] = [],
  desktopDefaults?: string[],
): BindingDefinition => ({ id, title, group, context, when, defaults, ...(desktopDefaults && { desktopDefaults }) });

export const bindingCatalogue: readonly BindingDefinition[] = [
  define("command-palette", "Open command palette", "Navigation", "global", "Anywhere, including dialogs", ["Mod+K"]),
  define("new-thread", "Create thread in current project", "Threads", "global", "Outside modal dialogs", [
    "Mod+Shift+O",
  ]),
  define("toggle-sidebar", "Toggle sidebar", "Navigation", "global", "Outside modal dialogs and open menus", ["Mod+B"]),
  define("open-settings", "Open settings", "Navigation", "global", "Outside modal dialogs"),
  ...(
    [
      ["threads", "Threads"],
      ["bots", "Bots"],
      ["connectors", "Connectors"],
      ["issues", "Issues"],
      ["pull-requests", "Pull requests"],
      ["projects", "Projects"],
      ["skills", "Skills"],
      ["automations", "Automations"],
    ] as const
  ).map(([id, label], i) =>
    define(`view:${id}`, `Go to ${label}`, "Navigation", "views", "Outside modal dialogs and open menus", [
      `Mod+${i + 1}`,
    ]),
  ),
  define(
    "workspace:next",
    "Switch to next tab",
    "Navigation",
    "workspace",
    "In a workspace",
    ["Alt+PageDown"],
    ["Ctrl+Tab", "Alt+PageDown"],
  ),
  define(
    "workspace:previous",
    "Switch to previous tab",
    "Navigation",
    "workspace",
    "In a workspace",
    ["Alt+PageUp"],
    ["Ctrl+Shift+Tab", "Alt+PageUp"],
  ),
  define("workspace:close", "Close active tab", "Navigation", "workspace", "A workspace tab is active", [], ["Mod+W"]),
  define("workspace:keep", "Keep preview tab", "Navigation", "workspace", "A preview tab is active"),
  define("file:go-line", "Go to line", "Navigation", "file", "Focus is inside the file viewer or editor", ["Mod+G"]),
  define("file:save", "Save file", "Navigation", "file", "Focus is inside the file editor", ["Mod+S"]),
  define("new-project", "Add project", "Navigation", "global", "Outside modal dialogs"),
  define(
    "new-thread-in",
    "Create thread in project",
    "Threads",
    "global",
    "Multiple projects available outside modal dialogs",
  ),
  define("theme", "Change theme", "Appearance", "global", "Outside modal dialogs"),
  define("appearance", "Change appearance", "Appearance", "global", "Outside modal dialogs"),
  define("chat-width", "Set thread width", "Appearance", "global", "Outside modal dialogs"),
  ...[
    ["interrupt", "Interrupt", "A thread is working"],
    ["side", "Create side thread", "A worker thread can branch"],
    ["fork", "Fork thread", "A thread can fork"],
    ["schedule", "Schedule a task", "A thread can schedule work"],
    ["model", "Set model and effort", "An open thread"],
    ["regenerate-title", "Regenerate title", "An open thread"],
    ["permissions", "Set permissions", "An open thread"],
    ["goal", "Set or replace goal", "A worker thread supports goals"],
    ["details", "Toggle thread details", "A thread is open"],
    ["copy-link", "Copy thread link", "A thread is open"],
    ["copy-id", "Copy thread id", "A thread is open"],
    ["copy-cwd", "Copy working directory", "A thread is open"],
  ].map(([id, title, when]) => define(`thread:${id}`, title!, "Threads", "thread", `${when} outside modal dialogs`)),
  ...["pin", "rename", "archive", "delete", "read", "filter"].map((id) =>
    define(
      `thread-action:${id}`,
      `${id[0]!.toUpperCase()}${id.slice(1)} thread`,
      "Threads",
      "thread",
      "A thread is open outside modal dialogs",
    ),
  ),
  define("composer:send", "Send message", "Composer", "composer", "A message can be sent from the focused composer", [
    "Enter",
  ]),
  define(
    "composer:alternate",
    "Queue or steer message",
    "Composer",
    "composer",
    "Queue or steer is available in the focused composer",
    ["Mod+Enter"],
  ),
  define("message:quote", "Quote selected text", "Messages", "selection", "A quotable selection in messages", [
    "Alt+Q",
  ]),
  define("model:favorite", "Toggle favorite model", "Models", "models", "Model picker open with an active model", [
    "Mod+Shift+F",
  ]),
  define("model:next-tab", "Show next model tab", "Models", "models", "Model picker open", ["Alt+ArrowDown"]),
  define("model:previous-tab", "Show previous model tab", "Models", "models", "Model picker open", ["Alt+ArrowUp"]),
  ...Array.from({ length: 9 }, (_, i) =>
    define(`model:pick-${i + 1}`, `Choose favorite model ${i + 1}`, "Models", "models", "Model picker open", [
      `Mod+${i + 1}`,
    ]),
  ),
];

/**
 * Hide shortcuts for views and controls that belong to Threads. The view shortcuts stay: a turned-off module keeps
 * its place in the navigation rail and leads to the setting that turns it back on.
 */
export function bindingEnabled(definition: BindingDefinition, modules: readonly string[]): boolean {
  if (modules.includes("threads")) return true;

  return (
    definition.group !== "Threads" &&
    !["workspace", "file", "thread", "composer"].includes(definition.context) &&
    definition.id !== "chat-width" &&
    !definition.id.startsWith("chat-width/")
  );
}

/** View shortcuts act like global ones, except inside the model picker, which handles its own number keys first. */
export function contextsOverlap(a: BindingContext, b: BindingContext): boolean {
  if (a === b || a === "global" || b === "global") return true;

  if (a === "views" || b === "views") return a !== "models" && b !== "models";

  if (
    (a === "workspace" && (b === "file" || b === "composer")) ||
    (b === "workspace" && (a === "file" || a === "composer"))
  )
    return true;

  return (a === "thread" && b !== "models") || (b === "thread" && a !== "models");
}

const modifiers = ["Mod", "Ctrl", "Meta", "Alt", "Shift"] as const;

const keyNames = [
  "Enter",
  "Tab",
  "Escape",
  "Space",
  "Backspace",
  "Delete",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
];

export function normalizeBinding(value: string): string | undefined {
  const parts = value.trim().split("+");
  const raw = parts.pop() ?? "";

  const key =
    raw.length === 1
      ? raw.toUpperCase()
      : (keyNames.find((k) => k.toLowerCase() === raw.toLowerCase()) ?? raw.toUpperCase());

  if (!/^[A-Z0-9]$|^F(?:[1-9]|1[0-2])$/.test(key) && !keyNames.includes(key)) return undefined;
  const selected = parts.map((p) => modifiers.find((m) => m.toLowerCase() === p.toLowerCase()));

  if (selected.some((p) => !p) || new Set(selected).size !== selected.length) return undefined;

  return [...modifiers.filter((m) => selected.includes(m)), key].join("+");
}
