import type { JsonObject } from "@canopy/domain/json";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { AutomationCall } from "./session-policy.ts";

const unsent = z.object({ delivery: z.literal("not_delivered"), retry: z.literal("safe") });

const explicitPolicy = z.object({
  retryable: z.literal(true),
  requires_fresh_snapshot: z.literal(false),
  strategy: z.literal("request_explicit_policy_then_retry_original"),
});

const noProgress = {
  physical_delivery_started: z.literal(false).optional(),
  action_may_have_completed: z.literal(false).optional(),
  completed_steps: z.literal(0).optional(),
  typed_keystrokes: z.literal(0).optional(),
};

const foreground = z.object({
  ...noProgress,
  foreground_effect: z.literal(true),
  check: z.literal("foreground").optional(),
  effect: z.enum(["focus_steal", "cursor_move"]).optional(),
  checks: z.never().optional(),
});

const preflight = z.strictObject({
  ...noProgress,
  actionable: z.literal(false),
  observed_bounds_hash: z.number().optional(),
  checks: z.array(z.object({ check: z.string(), status: z.enum(["pass", "fail"]) })).length(5),
});

// Only the missing semantic action may fail. In particular a disabled, hidden or
// unstable control can have a terminal POLICY_DENIED alongside another failure.
function missingAction(command: string, details: JsonObject) {
  if (command !== "click" && command !== "type") return false;
  const report = preflight.safeParse(details).data;

  if (!report) return false;
  const passing = new Set(["visible", "enabled", "policy", command === "click" ? "stable" : "editable"]);

  for (const { check, status } of report.checks) {
    if (status === "fail") {
      if (check !== "supported_action") return false;
    } else if (!passing.delete(check)) return false;
  }

  return passing.size === 0;
}

const inertScroll = z.strictObject({ kind: z.literal("scroll_advertised_but_inert"), ...noProgress });

const refusal = z.object({
  version: z.string().optional(),
  ok: z.literal(false),
  command: z.string(),
  error: z.object({
    message: z.string().optional(),
    code: z.enum(["POLICY_DENIED", "ACTION_NOT_SUPPORTED"]),
    disposition: unsent,
    details: z.record(z.string(), z.json()),
    recovery: explicitPolicy.optional(),
  }),
});

type Fallback = { reason: "foreground" | "scroll" | "unsupported"; native: z.infer<typeof refusal> };

// Only the native adapter can establish non-delivery. Never infer it from text or a missing effect.
export function desktopFallback(call: AutomationCall, result: CallToolResult): Fallback | undefined {
  if (!result.isError) return;
  const native = refusal.safeParse(result.structuredContent).data;

  if (!native || call.name !== "desktop_" + native.command.replaceAll("-", "_")) return;
  const { command, error } = native;

  // Native scroll reports an inert scrollbar without a recovery field. A partial
  // scroll or an unverified value write has a different disposition and details.
  if (error.code === "ACTION_NOT_SUPPORTED") {
    if (command === "scroll" && !error.recovery && inertScroll.safeParse(error.details).success)
      return { reason: "scroll", native };

    return;
  }

  if (!error.recovery) return;

  if (foreground.safeParse(error.details).success) return { reason: "foreground", native };

  return missingAction(command, error.details) ? { reason: "unsupported", native } : undefined;
}

const guidance = {
  click: "Click not sent. Unless background-only, use desktop_snapshot then desktop_click",
  set_value: "Edit not sent. Unless background-only, use desktop_snapshot then desktop_set_value",
  disabled: "Action not sent. Physical input is off. Stop here and tell the owner this action needs foreground access.",
  locked: "Action not sent. Wait for unlock with desktop_session_state, then verify the window and control again.",
  scroll:
    "Scroll not sent. Take a fresh snapshot and check the parent container or use desktop_scroll_to for the target item.",
  unsupported: "Action not sent. Take a fresh snapshot and choose a control or action the app supports.",
};

type Recovery = keyof typeof guidance;

// Only this bridge can signal recovery to the remote error filter. Never trust a
// native suggestion or pass through native text, arguments or AX labels remotely.
const recommendations = new WeakMap<CallToolResult, Recovery>();

export function desktopRecovery(result: CallToolResult | undefined) {
  return result && recommendations.get(result);
}

export function desktopGuidance(failure: Fallback, action: Recovery): CallToolResult {
  const { error, ...envelope } = failure.native;
  const { recovery: _recovery, ...details } = error;

  const suggestion =
    action === "click" || action === "set_value"
      ? guidance[action] +
        " on the same window. Match app and window_id, find the control again and use its new qualified ref_id. Verify with another snapshot. Physical input is enabled."
      : guidance[action];

  // Lead with the next step even in a short text preview. Do not retain native
  // instructions to request --headed and retry the consumed background reference.
  const structuredContent = { error: { suggestion, ...details }, ...envelope };

  const reply: CallToolResult = {
    isError: true,
    structuredContent,
    content: [{ type: "text", text: JSON.stringify(structuredContent) }],
  };

  recommendations.set(reply, action);

  return reply;
}
