import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { copySafePath } from "../workspace-copy-path.ts";
import { cost } from "./price.ts";

export function newAutomation() {
  return create(ui.PoolAutomationSchema, { source: "copy", botApproval: "ask" });
}

export function automationOn(automation: ui.PoolAutomation | undefined) {
  return !automation || automation.allowAgents || automation.botApproval !== "off";
}

export function automationForSave(automation: ui.PoolAutomation | undefined, allowed: boolean) {
  if (!automation) return undefined;

  if (!allowed || !automationOn(automation)) {
    return create(ui.PoolAutomationSchema, { source: "copy", botApproval: "off", grantId: automation.grantId });
  }

  const bots = automation.botApproval !== "off";

  return {
    ...automation,
    allBots: bots && automation.allBots,
    botIds: bots && !automation.allBots ? automation.botIds : [],
    branches: automation.source === "ssh" ? branchNames(automation) : [],
  };
}

function branchNames({ branches }: ui.PoolAutomation) {
  return branches.map((name) => name.trim()).filter(Boolean);
}

function branchError(automation: ui.PoolAutomation) {
  const names = branchNames(automation);

  if (!names.length || names.length > 64) return "Enter 1 to 64 branch names.";

  if (new Set(names).size !== names.length) return "Remove duplicate branch names.";

  for (const name of names) {
    if (
      name.length > 255 ||
      !copySafePath(name) ||
      name === "HEAD" ||
      name.includes("..") ||
      !name.split("/").every((part) => /^\w[\w.+-]*$/.test(part) && !part.endsWith(".lock"))
    )
      return "Enter exact Git branch names like main or feature/update. Remove spaces and wildcards.";
  }

  return undefined;
}

export function requiresCap(automation: ui.PoolAutomation, pool: ui.WorkerPool) {
  return pool.hourlyUsd > 0 && (automation.allowAgents || automation.botApproval === "automatic");
}

export function fullRun(pool: ui.WorkerPool) {
  return (pool.hourlyUsd * pool.ttlMinutes) / 60;
}

export function capError(automation: ui.PoolAutomation, pool: ui.WorkerPool) {
  const cap = automation.maxTaskUsd;

  if (!Number.isFinite(cap) || cap < 0)
    return requiresCap(automation, pool) ? "Enter a positive amount." : "Enter 0 or a positive amount.";

  if (!cap && !requiresCap(automation, pool)) return undefined;

  // Match the gateway's tolerance for fractional hourly rates.
  const run = fullRun(pool);
  const tolerance = 8 * Number.EPSILON * run;

  if (run - cap > tolerance) {
    const minimum = Math.ceil((run - tolerance) * 10_000) / 10_000;

    return `Enter at least ${cost(minimum)} to cover a full run.`;
  }

  return undefined;
}

export function automationProblem(automation: ui.PoolAutomation | undefined, pool: ui.WorkerPool) {
  if (!pool.allowAutomation || !automation || !automationOn(automation)) return "";

  if (automation.botApproval !== "off" && !automation.allBots && !automation.botIds.length)
    return "Choose at least one bot or turn off bot requests.";

  if (automation.source === "ssh") {
    const problem = branchError(automation);

    if (problem) return problem;
  }

  return capError(automation, pool) ? "Check the maximum cost per task." : "";
}

// Two bots can share a name. Keep the same identifying suffix in the editor and review.
export function botChoices(bots: ui.PoolBot[]) {
  const seen = new Set<string>();
  const repeated = new Set<string>();

  for (const { name } of bots) {
    if (seen.has(name)) repeated.add(name);
    seen.add(name);
  }

  return bots.map(({ id, name }) => ({
    id,
    name: repeated.has(name) && name ? name + " · " + id.slice(-8) : name || id,
  }));
}
