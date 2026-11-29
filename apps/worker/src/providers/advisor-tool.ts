import type { ThreadSpec } from "@canopy/contracts";
import { supportsAdvisor } from "@canopy/domain/harnesses";

export const ASK_ADVISOR = "ask_advisor";

export const advisorEnabled = (spec?: ThreadSpec): boolean =>
  !!spec?.advisor?.model && supportsAdvisor(spec.advisor.provider);

export const advisorTool = {
  name: ASK_ADVISOR,
  description:
    "Ask this thread’s advisor for a second opinion. Include a specific question and only relevant context, without secrets. For a standard review of the current plan or changes, supply review by itself to reuse an automatic review of that material. Treat the result as advice and make the final decision yourself.",
  inputSchema: {
    type: "object",
    properties: {
      question: { type: "string", maxLength: 2000 },
      context: { type: "string", maxLength: 8000 },
      review: { type: "string", enum: ["plan", "changes"] },
    },
    additionalProperties: false,
    anyOf: [{ required: ["question"] }, { required: ["review"] }],
  },
};
