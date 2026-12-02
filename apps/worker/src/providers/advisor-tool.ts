import type { ThreadSpec } from "@canopy/contracts";
import { PLATFORM_SERVER } from "@canopy/domain";
import { supportsAdvisor } from "@canopy/domain/harnesses";

export const ASK_ADVISOR = "ask_advisor";
export const ADVISOR_TIMEOUT_MS = 8 * 60_000;

// Let the worker record and return a timed-out consultation before the tool call expires.
export const ADVISOR_TOOL_TIMEOUT_MS = ADVISOR_TIMEOUT_MS + 30_000;

export const advisorEnabled = (spec?: ThreadSpec): boolean =>
  !!spec?.advisor?.model && supportsAdvisor(spec.advisor.provider);

const advisorDenials: ReadonlySet<string> = new Set([
  "mcp__*",
  `mcp__${PLATFORM_SERVER}`,
  `mcp__${PLATFORM_SERVER}__*`,
  `mcp__${PLATFORM_SERVER}__${ASK_ADVISOR}`,
]);

/** Automatic review comes from the owner’s advisor configuration. This check is only for agent-requested reviews. */
export function advisorToolAllowed(spec: ThreadSpec): boolean {
  const policy = spec.agentToolPolicy;

  return (
    !policy ||
    !(policy.hasTools || policy.tools.length || policy.disallowedTools.some((tool) => advisorDenials.has(tool)))
  );
}

export const advisorTool = {
  name: ASK_ADVISOR,
  description:
    "Ask this thread’s advisor for a second opinion. Include a specific question and only relevant context, without secrets. For a standard review of the current plan or changes, supply review by itself to reuse an automatic review of that material. Treat the result as advice and make the final decision yourself.",
  // Claude rejects top-level schema alternatives. The call handler requires a question or review.
  inputSchema: {
    type: "object",
    properties: {
      question: { type: "string", maxLength: 2000 },
      context: { type: "string", maxLength: 8000 },
      review: { type: "string", enum: ["plan", "changes"] },
    },
    additionalProperties: false,
  },
};
