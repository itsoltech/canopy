import { AgentTool, type RunAgentTool } from "@canopy/contracts";
import { validDeviceId } from "@canopy/domain/device-inventory";

export const botSession = (session: string) =>
  /^(?:browser|device)-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(session);

export function botDeviceKey(target: string): string[] {
  // Native press means a tap at a ref or coordinates, not a keyboard key.
  switch (target.toLowerCase()) {
    case "enter":
    case "return":
      return ["keyboard", "enter"];
    case "back":
      return ["back"];
    case "home":
      return ["home"];
    default:
      throw new Error("Choose Enter, Back or Home for the device.");
  }
}

export function validateBotScope(command: RunAgentTool): void {
  const { session, tool, operation, deviceId, platform, windowId, app, target, value } = command;
  const browser = session.startsWith("browser-");

  if (
    session !== session.toLowerCase() ||
    tool !== (browser ? AgentTool.BROWSER : AgentTool.DEVICE) ||
    windowId ||
    command.showBrowserWindow
  )
    throw new Error("Invalid bot automation scope.");

  if (browser ? platform || deviceId || app : !["ios", "android"].includes(platform) || !validDeviceId(deviceId))
    throw new Error("Invalid bot device selector.");

  if (!browser && (operation === "open" || operation === "close")) {
    if (!app.trim() || app !== app.trim() || /[:/\\]/.test(app) || app.startsWith("-") || target || value)
      throw new Error("Choose an installed app.");

    return;
  }

  if (app) throw new Error("Only device open and close take an app.");

  switch (operation) {
    case "open": {
      const url = URL.parse(target);

      if (!/^https?:\/\//i.test(target) || !url || url.username || url.password || value || /[\s\\]/.test(target))
        throw new Error("Open an HTTP or HTTPS address without embedded credentials.");

      return;
    }

    case "click":
    case "fill":
    case "type": {
      const ref = browser ? /^@e\d+$/.test(target) : /^@e\d+(?:~s\d+)?$/.test(target);

      if ((!browser && operation === "type" ? !!target : !ref) || (operation === "click" && value))
        throw new Error("Use a reference from the current snapshot.");

      return;
    }

    case "press":
      if (
        browser &&
        !target &&
        /^(?:[a-z0-9]|enter|return|tab|escape|space|backspace|delete|arrow(?:up|down|left|right)|home|end|pageup|pagedown|shift\+tab)$/i.test(
          value,
        )
      )
        return;

      if (!browser && !value) {
        botDeviceKey(target);

        return;
      }

      throw new Error("Unsupported automation key.");
    case "release":
    case "snapshot":
    case "screenshot":
    case "close":
      if (!target && !value) return;
  }

  throw new Error("Invalid bot automation operation.");
}
