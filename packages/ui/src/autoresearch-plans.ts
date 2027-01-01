import { PermissionMode, type Provider, type ui } from "@canopy/contracts";
import {
  documentTarget,
  meetsLimit,
  parseResearchPlanReply,
  parseResearchTemplates,
  parseResearchValidation,
  researchPermission,
  researchTextLimit,
  validResearchPath,
  type ResearchConfig,
  type ResearchRun,
  type ResearchTrial,
} from "@canopy/domain/autoresearch";
import { formatBytes } from "@canopy/domain/format";
import { supportsThreadPermission } from "@canopy/domain/harnesses";
import { effectiveThreadDefaults } from "@canopy/domain/new-thread-choices";
import { readFleet } from "./autoresearch-fields.ts";
import { parseObject, str } from "@canopy/domain/json";
import type { ResearchRequest } from "./autoresearch-client.ts";

export {
  applyFleet,
  applyPlanValues,
  fleetFields,
  planFields,
  planValues,
  readFleet,
  type FleetFields,
} from "./autoresearch-fields.ts";

type Target = NonNullable<ReturnType<typeof documentTarget>>;

function itemCount(count: number) {
  return count === 1 ? "1 item" : count.toLocaleString() + " items";
}

export function itemTargetLabel({ count, percent }: Target) {
  const items = itemCount(count);

  return percent ? items + " · " + percent.toLocaleString() + "% pass rate" : items;
}

export function targetChange(before: ResearchConfig, after: ResearchConfig) {
  const original = documentTarget(before);
  const proposed = documentTarget(after);

  if (!original || (original.count === proposed?.count && original.percent === proposed.percent)) return;

  if (!proposed) return "The proposal removes your item target. Check the instructions before applying.";

  if (proposed.percent === original.percent)
    return `The agent proposes ${itemCount(proposed.count)} instead of ${original.count.toLocaleString()}. Review the change before applying.`;

  if (proposed.count === original.count) {
    if (!proposed.percent)
      return `The proposal removes the ${original.percent}% pass rate. Check the target before applying.`;

    if (!original.percent)
      return `The proposal adds a ${proposed.percent}% pass rate. Check the target before applying.`;

    return `The proposed pass rate changes from ${original.percent}% to ${proposed.percent}%. Review the change before applying.`;
  }

  return `The agent proposes “${itemTargetLabel(proposed)}” instead of “${itemTargetLabel(original)}”. Review the change before applying.`;
}

// Keep a single source of truth across older clients, manual edits, templates and planner replies.
export function removeItemTarget(instructions: string) {
  if (!documentTarget({ mode: "sources", instructions })) return instructions;
  const text = instructions.trimStart();
  const end = text.indexOf("\n");

  return end < 0 ? "" : text.slice(end + 1);
}

/** For previews that show the item target separately. Editing and copying use the original text. */
export function displayInstructions(config: ResearchConfig) {
  const text = config.instructions ?? "";

  return config.mode === "sources" ? removeItemTarget(text) : text;
}

// Validation also serves clients without a separate target row. Omit only the
// matching numeric suffix, preserving worker details and any additional warnings.
export function displayValidationSummary({ config, summary }: { config: ResearchConfig; summary: string }) {
  const target = documentTarget(config);

  if (!target) return summary;

  const details =
    ` The minimum count is ${target.count.toLocaleString("en-US")}.` +
    (target.percent ? ` At least ${target.percent}% must pass individual review.` : "");

  return summary.endsWith(details) ? summary.slice(0, -details.length) : summary;
}

export function setItemTarget(
  instructions: string,
  count: string,
  percent: string,
): { error: string; field: "items" | "passRate" | "instructions" } | { instructions: string } {
  const minimum = count.trim();
  const rate = percent.trim();

  if (!/^[1-9]\d{0,8}$/.test(minimum))
    return { field: "items", error: `Enter a whole number of items from 1 to ${(999999999).toLocaleString()}.` };

  if (rate && !/^(?:100|[1-9]\d?)$/.test(rate))
    return { field: "passRate", error: "Enter a whole percentage from 1 to 100 or leave the pass rate blank." };
  const header = "Deliverables v1: " + minimum + (rate ? " / " + rate + "%" : "");
  const body = removeItemTarget(instructions);
  const next = body ? header + "\n" + body : header;

  if (next.length > researchTextLimit)
    return { field: "instructions", error: "The target won’t fit. Shorten the research instructions and try again." };

  return { instructions: next };
}

export function researchThreadMode(
  user: ui.ThreadDefaults | undefined,
  project: ui.ThreadDefaults | undefined,
  provider: Provider | undefined,
  os: string | undefined,
  selected?: PermissionMode,
) {
  const mode = selected || effectiveThreadDefaults(user, project).permissionMode || PermissionMode.ASK;

  return provider && !supportsThreadPermission(provider, mode, os) ? PermissionMode.ASK : mode;
}

// An older gateway can accept a run while ignoring newer, optional fields.
export function reviewedSelection(requested: ResearchConfig, approved: ResearchConfig) {
  if (researchPermission(requested) !== researchPermission(approved)) return false;

  if (JSON.stringify(readFleet(requested)) !== JSON.stringify(readFleet(approved))) return false;

  if (requested.autoAgents) {
    const secondary = requested.mode === "measure" ? "implementer" : "reviewer";
    const roles = approved.assignments?.map((agent) => agent.role);

    if (!roles?.includes("researcher") || !roles.includes(secondary)) return false;
  }

  const { fleet } = approved;

  if (!fleet) return !requested.fleet;

  if (fleet.pool && (!fleet.pool.revision || fleet.pool.estimatedUsd === undefined)) return false;
  const paths = [...fleet.dataPaths, ...(fleet.reuse ?? []).map((ref) => ref.path)];

  return paths.length === (fleet.inputs?.length ?? 0) && paths.every((path, i) => fleet.inputs?.[i]?.path === path);
}

export function researchFileSize(bytes: number) {
  if (bytes >= 1024 ** 4) return (bytes / 1024 ** 4).toFixed(2) + " TB";

  if (bytes >= 1024 ** 3) return (bytes / 1024 ** 3).toFixed(2) + " GB";

  return formatBytes(bytes);
}

export function researchPlans(request: ResearchRequest) {
  return {
    async plan(id: string, config: ResearchConfig, message: string, threadId?: string, signal?: AbortSignal) {
      return parseResearchPlanReply(await request("plan", id, JSON.stringify({ config, message, threadId }), signal));
    },
    async proposal(id: string, threadId: string, signal?: AbortSignal) {
      return parseResearchPlanReply(await request("proposal", id, JSON.stringify({ threadId }), signal));
    },
    async validate(config: ResearchConfig, signal?: AbortSignal) {
      return parseResearchValidation(await request("validate", "", JSON.stringify(config), signal));
    },
    async templates(signal?: AbortSignal) {
      return parseResearchTemplates(await request("templates", "", "", signal));
    },
    async save(id: string, name: string, config: ResearchConfig) {
      await request("saveTemplate", id, JSON.stringify({ name, config }));
    },
    async remove(id: string) {
      await request("removeTemplate", id, "");
    },
    async enqueue(id: string, hypothesis: string) {
      await request("enqueue", id, JSON.stringify({ hypothesis }));
    },
    async restore(id: string, index: number): Promise<string> {
      const result = parseObject(await request("restore", id, JSON.stringify({ index })));
      const path = str(result["path"]);

      if (!validResearchPath(path))
        throw new Error("Canopy couldn’t confirm the restore location. Check the workspace.");

      return path;
    },
  };
}

type Point = { trial: ResearchTrial; scores: number[] };

function compare(a: Point, b: Point) {
  for (const [i, value] of a.scores.entries()) {
    if (value !== b.scores[i]) return value - b.scores[i]!;
  }

  return a.trial.index - b.trial.index;
}

// Sort best first. Every possible dominator is now earlier in the list.
// Keep the earliest representative of a tie, and scan just once for two metrics.
export function paretoTrials({ config, trials }: ResearchRun): readonly ResearchTrial[] {
  if (config.mode !== "measure" || !config.objectives?.length) return [];
  const goals = [config, ...config.objectives];
  const points: Point[] = [];

  for (const trial of trials) {
    if (
      trial.pruned ||
      trial.decision === "pending" ||
      trial.decision === "guardrail" ||
      !meetsLimit(config, trial.metrics)
    )
      continue;
    const scores: number[] = [];

    for (const { metric, direction } of goals) {
      const value = trial.metrics[metric];

      if (!Number.isFinite(value) || value === undefined) break;
      scores.push(direction === "min" ? value : -value);
    }

    if (scores.length === goals.length) points.push({ trial, scores });
  }

  const frontier: Point[] = [];

  for (const point of points.sort(compare)) {
    const dominated =
      goals.length === 2
        ? (frontier.at(-1)?.scores[1] ?? Infinity) <= point.scores[1]!
        : frontier.some(({ scores }) => scores.every((value, i) => value <= point.scores[i]!));

    if (!dominated) frontier.push(point);
  }

  return frontier.map(({ trial }) => trial);
}
