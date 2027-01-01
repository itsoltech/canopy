import type { RunAgentTool } from "@canopy/contracts";
import { parseObject, str } from "@canopy/domain/json";
import { remoteDesktopNames } from "@canopy/domain/remote-desktop-tools";

export const desktopInputNotice =
  "Actions can change which window has focus. With physical input enabled, Agent Desktop can also move the pointer and send keystrokes. Access to open apps on a locked Mac needs separate permission.";

export const desktopDataNotice =
  "Access includes signed-in windows, notifications and the ability to read and change clipboard text.";

const background = new Map([
  ["windows", "list open windows"],
  ["snapshot", "read controls"],
  ["click", "click a control"],
  ["set_value", "replace a field’s contents"],
]);

/** Project only validated operation names. Keep text, keys, search terms and window titles private. */
export function desktopOperation({ operation, desktopMcp }: RunAgentTool) {
  const name =
    operation === "catalog" && desktopMcp ? str(parseObject(desktopMcp.argumentsJson)["name"]) : desktopMcp?.name;

  const action = desktopMcp?.name === "desktop_background" ? str(parseObject(desktopMcp.argumentsJson)["action"]) : "";

  return {
    operation,
    ...(name && remoteDesktopNames.has(name) && { name }),
    ...(background.has(action) && { action }),
  };
}

const actions = new Map([
  ["snapshot", "read controls"],
  ["screenshot", "take a screenshot"],
  ["find", "search for controls"],
  ["get", "read a control’s properties"],
  ["is", "check a control’s state"],
  ["click", "click a control"],
  ["double_click", "double-click a control"],
  ["triple_click", "triple-click a control"],
  ["right_click", "open a context menu"],
  ["type", "type text"],
  ["fill", "fill a field"],
  ["set_value", "replace a field’s contents"],
  ["clear", "clear a field"],
  ["focus", "move keyboard focus to a control"],
  ["select", "select an option"],
  ["toggle", "toggle a control"],
  ["check", "select a checkbox"],
  ["uncheck", "clear a checkbox"],
  ["expand", "expand a control"],
  ["collapse", "collapse a control"],
  ["scroll", "scroll in a control"],
  ["scroll_to", "scroll to a control"],
  ["press", "press a key or shortcut"],
  ["hover", "move the pointer over a target"],
  ["drag", "drag with the pointer"],
  ["mouse_move", "move the pointer"],
  ["mouse_click", "click at screen coordinates"],
  ["mouse_wheel", "scroll at screen coordinates"],
  ["list_apps", "list running apps"],
  ["list_displays", "list connected displays"],
  ["list_windows", "list open windows"],
  ["list_surfaces", "list windows and menus"],
  ["open_system_surface", "open a system menu or panel"],
  ["focus_window", "bring a window to the front"],
  ["resize_window", "resize a window"],
  ["move_window", "move a window"],
  ["minimize", "minimize a window"],
  ["maximize", "maximize a window"],
  ["restore", "restore a window"],
  ["list_notifications", "read notifications"],
  ["dismiss_notification", "dismiss a notification"],
  ["dismiss_all_notifications", "dismiss all notifications"],
  ["notification_action", "click a button on a notification"],
  ["clipboard_get", "read text from the clipboard"],
  ["clipboard_set", "replace the clipboard contents with text"],
  ["clipboard_clear", "clear the clipboard"],
  ["wait", "wait for a desktop change"],
  ["permissions", "check desktop permissions"],
  ["status", "check Agent Desktop status"],
  ["version", "check the Agent Desktop version"],
  ["session_state", "check whether the desktop is locked"],
]);

export function desktopAction(command: RunAgentTool) {
  const { operation, name, action } = desktopOperation(command);

  if (operation === "catalog") return name ? "check the inputs for a desktop action" : "list available desktop actions";

  const app = command.app;
  const label = app ? `“${app}”` : "an app";
  const verb = name ? name.slice("desktop_".length) : operation;

  if (verb === "open" || verb === "launch") return `open ${label}`;

  if (verb === "close" || verb === "close_app") return `close ${label}`;

  if (verb === "screenshot" && !app && !command.windowId) return "take a screenshot of the display";

  const intent = action ? background.get(action) : actions.get(verb);
  const detail = intent ?? verb.replaceAll("_", " ");
  const target = command.windowId || command.target;

  return `${detail}${app ? ` in ${label}` : ""}${target ? ` (${target})` : ""}${action ? " in the background" : ""}`;
}
