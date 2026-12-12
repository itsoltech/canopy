import { InteractionKind, type InteractionPrompt } from "@canopy/contracts";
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

/** Match the tool before decoding so missing details can never expose a session grant. */
export function elevatedInputPermission(prompt: Pick<InteractionPrompt, "kind" | "toolName" | "requestJson">) {
  if (prompt.kind !== InteractionKind.PERMISSION || prompt.toolName !== elevatedInputTool) return;

  const request = parseObject(prompt.requestJson);
  const input = objectOf(request["input"]);
  const app = str(input["app"]);
  const pid = num(input["pid"]);
  const description = str(request["description"]);
  const title = "Allow control of this app?";

  if (!app.trim() || !Number.isSafeInteger(pid) || pid <= 0 || !description.trim()) {
    return { title, before: "", target: "", after: "Canopy couldn’t read the request details.", complete: false };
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
  };
}

export type ElevatedInputPermission = NonNullable<ReturnType<typeof elevatedInputPermission>>;
