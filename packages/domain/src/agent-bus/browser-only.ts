import { AgentTool, Provider, type AgentToolCall, type ThreadSpec, type UserInput } from "@canopy/contracts";
import { Result, Schema } from "effect";
import { decodeAgentBusCall } from "./tools.ts";
import { browserHandoffProblem } from "./questions.ts";

export function browserTextOnly(input: UserInput): boolean {
  return input.shellCommand === undefined && !input.shellResult && !input.mentions.length && !input.attachments.length;
}

export function browserOnlySpec(spec: ThreadSpec): boolean {
  return (
    spec.browserOnly &&
    spec.provider === Provider.CODEX &&
    !!spec.model.trim() &&
    spec.hasDelegatingBot &&
    spec.localMcpTools.length === 1 &&
    spec.localMcpTools[0] === AgentTool.BROWSER &&
    !spec.remoteDesktopTools &&
    !spec.remoteDeviceTools &&
    !spec.enableAgentBus &&
    !spec.connectorTools.length &&
    !spec.nativeSubagents &&
    !spec.nativeScheduling &&
    !spec.enableMemory &&
    !spec.enableWorktreeSwitch &&
    !spec.enablePluginProposal &&
    !spec.projectSecretsConfigured &&
    !spec.sandboxProfile &&
    !spec.advisor &&
    !spec.agentToolPolicy
  );
}

export function browserBusCall(call: AgentToolCall) {
  if (call.connectorAccountId || call.botId || !["ask_user", "message_delegating_bot"].includes(call.toolName))
    return false;
  const decoded = decodeAgentBusCall(call.toolName, call.argumentsJson);

  if (Result.isFailure(decoded)) return false;
  const { tool, args } = decoded.success;

  if (tool === "ask_user") return args.browser_handoff === true && !browserHandoffProblem(args);

  return tool === "message_delegating_bot" && !args.attachment_paths;
}

// Validate the effective arguments after the private bridge has bound the session. A new
// upstream flag or tool must never implicitly enable a file, script, flow or login operation.
const optionalBool = Schema.optionalKey(Schema.Boolean);
const operand = Schema.String.check(Schema.isPattern(/^(?!-)[^\0]+$/u));
const observe = { observe: optionalBool };
const target = { selector: operand, ...observe };

const tools = {
  vault_fill: { profile: Schema.String.check(Schema.isUUID()) },
  vault_restore: {
    login: Schema.String.check(Schema.isUUID()),
    url: Schema.String.check(
      Schema.isMaxLength(2048),
      Schema.makeFilter((value) => {
        const url = URL.parse(value);

        return !!url && value.startsWith("https://") && !url.username && !url.password && !url.hash && !url.search;
      }),
    ),
  },
  vault_sign_in: { login: Schema.String.check(Schema.isUUID()) },
  open: {
    url: Schema.String.check(
      Schema.makeFilter((value) => {
        const url = URL.parse(value);

        return !!url && /^https?:\/\//iu.test(value) && !url.username && !url.password;
      }),
    ),
    timeoutMs: Schema.optionalKey(Schema.Int),
    ...observe,
  },
  snapshot: {
    interactive: optionalBool,
    compact: optionalBool,
    delta: optionalBool,
    full: optionalBool,
    includeUrls: optionalBool,
    depth: Schema.optionalKey(Schema.Int),
    selector: Schema.optionalKey(operand),
  },
  click: target,
  check: target,
  uncheck: target,
  fill: { ...target, text: Schema.String.check(Schema.isPattern(/^(?!-)[^\0]*$/u)) },
  select: { ...target, values: Schema.Array(operand), by: Schema.optionalKey(Schema.Literals(["value", "label"])) },
  press: {
    ...observe,
    key: Schema.Literals([
      "Tab",
      "Enter",
      "Escape",
      "Space",
      "ArrowUp",
      "ArrowDown",
      "ArrowLeft",
      "ArrowRight",
      "Backspace",
    ]),
  },
  scroll: {
    ...observe,
    direction: Schema.optionalKey(Schema.Literals(["up", "down", "left", "right"])),
    amount: Schema.optionalKey(Schema.Int),
    selector: Schema.optionalKey(operand),
  },
  get_title: {},
  get_url: {},
  get_text: { selector: operand },
  back: observe,
  forward: observe,
  reload: observe,
};

const allowed = new Map(
  Object.entries(tools).map(
    ([name, fields]) =>
      [
        "agent_browser_" + name,
        Schema.decodeUnknownOption(Schema.Struct({ ...fields, session: Schema.String })),
      ] as const,
  ),
);

export const browserOnlyTools = [...allowed.keys()];

export function browserAutomation(threadId: string, name: string, args: typeof Schema.JsonObject.Type) {
  return args["session"] === threadId && allowed.get(name)?.(args, { onExcessProperty: "error" })._tag === "Some";
}
