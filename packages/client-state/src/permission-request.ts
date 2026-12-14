import { InteractionKind, ui, type InteractionPrompt } from "@canopy/contracts";
import { humanizeToolName } from "@canopy/domain/humanize";
import { num, objectOf, parseObject, str } from "@canopy/domain/json";

const elevatedInputTool = "agent-desktop · desktop_request_elevated_input";
const backgroundTool = "agent-desktop · desktop_background";

const subjects = new Map([
  ["shell", "Run a command"],
  ["apply_patch", "Apply a change"],
  ["permissions", "Extra permissions"],
]);

export function permissionSubject(toolName: string, desktop: DesktopPermission | undefined) {
  if (toolName === backgroundTool)
    return desktop?.target ? `Background access to ${desktop.target}` : "Background access to an app";

  if (desktop) return desktop.target ? `Control ${desktop.target}` : "Control an app running as administrator";

  return subjects.get(toolName) ?? humanizeToolName(toolName);
}

export const desktopInputOptions = [
  { scope: ui.DesktopInputScope.TURN, label: "Allow for this turn" },
  { scope: ui.DesktopInputScope.THREAD, label: "Always allow in this thread" },
];

export const desktopInputScopeLabel = "All apps on this computer";

export function desktopInputAttribution(prompt: InteractionPrompt) {
  if (prompt.outcome !== "allowed" || !prompt.toolName.startsWith("agent-desktop · ")) return;
  const response = parseObject(prompt.responseJson);
  const scope = prompt.toolName === elevatedInputTool ? response["desktopInputScope"] : undefined;

  if (scope !== ui.DesktopInputScope.TURN && scope !== ui.DesktopInputScope.THREAD)
    return response["automatic"] === true ? "allowed automatically" : undefined;
  const period = scope === ui.DesktopInputScope.TURN ? "turn" : "thread";

  return response["automatic"] === true
    ? `allowed by your ${period} approval`
    : `you allowed all apps for this ${period}`;
}

/** Neither desktop approval grants session access. Incomplete requests can only be denied. */
export function desktopPermission(prompt: Pick<InteractionPrompt, "kind" | "toolName" | "requestJson">) {
  if (prompt.kind !== InteractionKind.PERMISSION) return;
  const background = prompt.toolName === backgroundTool;

  if (!background && prompt.toolName !== elevatedInputTool) return;

  const request = parseObject(prompt.requestJson);
  const input = objectOf(request["input"]);
  const app = str(input["app"]);
  const pid = num(input["pid"]);
  const description = str(request["description"]);

  const labels = background
    ? {
        title: input["locked"] === true ? "Allow one action while locked?" : "Allow one background action?",
        allowLabel: "Allow once",
      }
    : { title: "Allow control of this app?", allowLabel: "Allow once" };

  if (!app.trim() || !description.trim() || (!background && (!Number.isSafeInteger(pid) || pid <= 0))) {
    return {
      ...labels,
      before: "",
      target: "",
      after: "Canopy couldn’t read the request details.",
      complete: false,
      scopes: false,
    };
  }

  const target = background ? `“${app}”` : `“${app}” (PID ${pid})`;
  const index = description.indexOf(target);

  // Keep the exact target visible even if the gateway changes its wording.
  return {
    ...labels,
    before: index < 0 ? "" : description.slice(0, index),
    target,
    after: index < 0 ? `\n${description}` : description.slice(index + target.length),
    complete: true,
    scopes: !background && request["desktopInputScopes"] === true,
  };
}

export type DesktopPermission = NonNullable<ReturnType<typeof desktopPermission>>;
