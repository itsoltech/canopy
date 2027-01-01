import { InteractionKind, ui, type InteractionPrompt } from "@canopy/contracts";
import { REMOTE_DESKTOP_PERMISSION } from "@canopy/domain/remote-desktop-guidance";
import { humanizeToolName } from "@canopy/domain/humanize";
import { num, objectOf, parseObject, str } from "@canopy/domain/json";

const elevatedInputTool = "agent-desktop · desktop_request_elevated_input";
const backgroundTool = "agent-desktop · desktop_background";
const threadShellTool = "thread_shell";
const sshShellTool = "ssh_shell";

const subjects = new Map([
  ["shell", "Run a command"],
  [threadShellTool, "Run a command"],
  [sshShellTool, "Run an SSH command"],
  ["apply_patch", "Apply a change"],
  ["permissions", "Extra permissions"],
]);

export function isPersistentShellTool(toolName: string) {
  return toolName === threadShellTool || toolName === sshShellTool;
}

export function permissionActions(toolName: string, desktop: DesktopPermission | undefined) {
  if (isPersistentShellTool(toolName))
    return {
      title: toolName === sshShellTool ? "Allow this SSH command?" : "Allow this command?",
      allowLabel: "Allow once",
      showSessionOption: false,
    };

  return { title: desktop?.title, allowLabel: desktop?.allowLabel ?? "Allow", showSessionOption: !desktop };
}

export function permissionSubject(toolName: string, desktop: DesktopPermission | undefined) {
  if (toolName === REMOTE_DESKTOP_PERMISSION) return desktop?.target ? `Desktop access on ${desktop.target}` : toolName;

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

/** Desktop approvals never grant session access. Incomplete requests can only be denied. */
export function desktopPermission(prompt: Pick<InteractionPrompt, "kind" | "toolName" | "requestJson">) {
  if (prompt.kind !== InteractionKind.PERMISSION) return;
  const background = prompt.toolName === backgroundTool;

  const remote = prompt.toolName === REMOTE_DESKTOP_PERMISSION;

  if (!remote && !background && prompt.toolName !== elevatedInputTool) return;

  const request = parseObject(prompt.requestJson);
  const input = objectOf(request["input"]);
  const app = str(input["app"]);
  const pid = num(input["pid"]);
  const description = str(request["description"]);

  if (remote) {
    const computer = str(input["computer"]);
    const turn = input["scope"] === "turn";
    const target = `“${computer}”`;
    const index = description.lastIndexOf(target);
    const complete = Boolean(computer.trim() && index >= 0 && (turn || input["scope"] === "once"));

    return {
      title: turn ? "Allow desktop access for this turn?" : "Allow one desktop action?",
      allowLabel: turn ? "Allow" : "Allow once",
      before: complete ? description.slice(0, index) : "",
      target: complete ? target : "",
      after: complete
        ? description.slice(index + target.length)
        : "Canopy couldn’t read the request. Deny it and ask the agent to try again.",
      complete,
      scopes: false,
    };
  }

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
