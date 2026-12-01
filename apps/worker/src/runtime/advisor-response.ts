import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { AdvisorSeverity, AdvisorTrigger, UsageSchema, type Usage } from "@canopy/contracts";
import { Option, Schema } from "effect";
import { tokenFields } from "../providers/token-usage.ts";
import { compactAdvisorText } from "./advisor-material.ts";

const severity = {
  none: AdvisorSeverity.NONE,
  nit: AdvisorSeverity.NIT,
  concern: AdvisorSeverity.CONCERN,
  blocker: AdvisorSeverity.BLOCKER,
} as const;

const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ severity: Schema.Literals(["none", "nit", "concern", "blocker"]), advice: Schema.String }),
  ),
);

export function advisorResponse(text: string, trigger: AdvisorTrigger) {
  const clean = text.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, "$1");
  const parsed = decode(clean);

  if (Option.isNone(parsed)) return;
  const finding = parsed.value;
  const advice = compactAdvisorText(finding.advice, 5000);

  if (finding.severity !== "none" && !advice) return;

  return {
    severity: severity[finding.severity],
    advice: finding.severity === "none" && trigger !== AdvisorTrigger.REQUESTED ? "" : advice,
  };
}

/** The gateway stores a cumulative counter per consultation and model across investigative calls. */
export function addAdvisorUsage(
  totals: Map<string, Usage>,
  additions: readonly MessageInitShape<typeof UsageSchema>[],
  defaultModel: string,
) {
  for (const addition of additions) {
    const usage = create(UsageSchema, addition);
    const key = usage.model || defaultModel;
    const total = totals.get(key);

    if (!total) {
      totals.set(key, usage);
      continue;
    }

    for (const field of tokenFields) total[field] += usage[field];

    for (const field of ["reportedCostUsd", "estimatedCostUsd"] as const) {
      const current = total[field];
      const next = usage[field];
      total[field] = current !== undefined && next !== undefined ? current + next : undefined;
    }

    total.costUsd += usage.costUsd;

    if (total.pricingVersion !== usage.pricingVersion) total.pricingVersion = "";
  }
}
