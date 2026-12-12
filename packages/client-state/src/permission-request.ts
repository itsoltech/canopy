import { InteractionKind, ui, type InteractionPrompt } from "@canopy/contracts";
import { humanizeToolName } from "@canopy/domain/humanize";
import { num, objectOf, parseObject, str } from "@canopy/domain/json";

const elevatedInputTool = "agent-desktop · desktop_request_elevated_input";

const subjects = new Map([
  ["shell", "Run a command"],
  ["apply_patch", "Apply a change"],
  ["permissions", "Extra permissions"],
]);

export function permissionSubject(toolName: string, elevated: ElevatedInputPermission | undefined) {
  if (elevated) return elevated.target ? `Control ${elevated.target}` : "Control an app running as administrator";

  return subjects.get(toolName) ?? humanizeToolName(toolName);
}

export const desktopInputOptions = [
  { scope: ui.DesktopInputScope.TURN, label: "Allow for this turn" },
  { scope: ui.DesktopInputScope.THREAD, label: "Always allow in this thread" },
];

export const desktopInputScopeLabel = "All apps on this computer";

export function desktopInputAttribution(prompt: InteractionPrompt) {
  if (prompt.toolName !== elevatedInputTool || prompt.outcome !== "allowed") return;
  const response = parseObject(prompt.responseJson);
  const scope = response["desktopInputScope"];

  if (scope !== ui.DesktopInputScope.TURN && scope !== ui.DesktopInputScope.THREAD) return;
  const period = scope === ui.DesktopInputScope.TURN ? "turn" : "thread";

  return response["automatic"] === true
    ? `allowed by your ${period} approval`
    : `you allowed all apps for this ${period}`;
}

/** Older gateways only support one window. Incomplete requests can only be denied. */
export function elevatedInputPermission(prompt: Pick<InteractionPrompt, "kind" | "toolName" | "requestJson">) {
  if (prompt.kind !== InteractionKind.PERMISSION || prompt.toolName !== elevatedInputTool) return;

  const request = parseObject(prompt.requestJson);
  const input = objectOf(request["input"]);
  const app = str(input["app"]);
  const pid = num(input["pid"]);
  const description = str(request["description"]);
  const title = "Allow control of this app?";

  if (!app.trim() || !Number.isSafeInteger(pid) || pid <= 0 || !description.trim()) {
    return {
      title,
      before: "",
      target: "",
      after: "Canopy couldn’t read the request details.",
      complete: false,
      scopes: false,
    };
  }

  const target = `“${app}” (PID ${pid})`;
  const index = description.indexOf(target);

  // Emphasize the exact process in the warning. Keep it visible if the gateway changes its wording.
  return {
    title,
    before: index < 0 ? "" : description.slice(0, index),
    target,
    after: index < 0 ? `\n${description}` : description.slice(index + target.length),
    complete: true,
    scopes: request["desktopInputScopes"] === true,
  };
}

export type ElevatedInputPermission = NonNullable<ReturnType<typeof elevatedInputPermission>>;
