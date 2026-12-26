import { isIPv6 } from "node:net";
import { SHELL_INPUT_TIMEOUT_MS, type JsonValue, type ToolJsonSpec } from "@canopy/domain";
import { Schema } from "effect";
import { jsonObject, jsonString } from "./json.ts";

export const SSH_SHELL = "ssh_shell";

export function sshDestination(target: string) {
  const match =
    /^([a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63})@(?:\[([a-fA-F0-9:]+)\]|([a-zA-Z0-9][a-zA-Z0-9.-]{0,252}))(?::([1-9][0-9]{0,4}))?$/.exec(
      target,
    );

  if (!match || (match[2] && !isIPv6(match[2]))) return;
  const port = Number(match[4] ?? 22);

  if (port > 65535) return;

  return { user: match[1]!, host: (match[2] ?? match[3]!).toLowerCase(), port };
}

const target = Schema.String.check(Schema.isMinLength(3), Schema.isMaxLength(330));
const sessionId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64));
const cwd = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(16_384));
const command = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64 * 1024));
const timeout = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: SHELL_INPUT_TIMEOUT_MS }));

// Providers expect an object schema at the top level. Enforce the exact fields for each action on receipt.
const input = Schema.Struct({
  action: Schema.Literals(["open", "status", "run", "close"]),
  target: Schema.optionalKey(target),
  session_id: Schema.optionalKey(sessionId),
  expected_cwd: Schema.optionalKey(cwd),
  command: Schema.optionalKey(command),
  timeout_ms: Schema.optionalKey(timeout),
});

const actions = Schema.Union([
  Schema.Struct({ action: Schema.Literal("open"), target }),
  Schema.Struct({ action: Schema.Literal("status") }),
  Schema.Struct({ action: Schema.Literal("close"), session_id: sessionId }),
  Schema.Struct({
    action: Schema.Literal("run"),
    target,
    session_id: sessionId,
    expected_cwd: cwd,
    command,
    timeout_ms: Schema.optionalKey(timeout),
  }),
]);

export const decodeSshOperation = Schema.decodeUnknownOption(Schema.fromJsonString(actions), {
  onExcessProperty: "error",
});

export const sshShellTool = {
  name: SSH_SHELL,
  description:
    "Use one persistent remote POSIX shell in this thread for authorized SSH work. Open with action=open and target=user@host[:port] (known host, default key or SSH agent, no aliases, flags or passwords). Use action=status alone for the last reported context. For action=run copy target, session_id and expected_cwd from the latest result and supply command. Use cd on its own and check the new directory before changes. Foreground only. timeout_ms defaults to 30000 and is capped at 120000. Close with action=close and session_id. Idle limit 15 minutes. Never replay a command after an uncertain result.",
  inputSchema: Schema.toJsonSchemaDocument(input, { onExcessProperty: "error" }).schema,
} satisfies ToolJsonSpec;

/** Keep the destination visible even in a collapsed command row. */
export function sshShellLabel(input: JsonValue | undefined): string {
  const args = jsonObject(input);
  const action = jsonString(args?.["action"]);
  const target = jsonString(args?.["target"]);

  if (action === "status" || action === "close") return "SSH " + action;

  if ((action !== "run" && action !== "open") || !sshDestination(target)) return "SSH (invalid request)";

  if (action === "run")
    return (
      "SSH " + target + " " + JSON.stringify(jsonString(args?.["expected_cwd"])) + " $ " + jsonString(args?.["command"])
    );

  return "SSH open " + target;
}
