import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { DEFAULT_BUS_LIMITS } from "@canopy/domain";
import {
  decodeGraph,
  emptyEvent,
  graphProblem,
  isTrigger,
  type FlowEvent,
  type FlowGraph,
  type Trigger,
} from "@canopy/domain/automations";
import { getFlow, listFlows, saveFlow, deleteFlow, claimFlow, type FlowRow } from "../store/automations.ts";
import { cronProblem, nextCronRun } from "../store/cron.ts";
import type { GatewayCore } from "./core.ts";
import { coreState, InvalidError, isTimeZone } from "./core-context.ts";
import { checkTargets, executeFlow } from "./flow-actions.ts";

function present({ id, revision, name, enabled, graphJson, status, nextRunAt, runs }: FlowRow) {
  return create(ui.AutomationSchema, { id, revision, name, enabled, graphJson, status, nextRunAt, runs });
}

export function readGraph(json: string) {
  let flow: FlowGraph;

  try {
    if (json.length > 100_000) throw new InvalidError("Use a smaller automation.");
    flow = decodeGraph(json);
  } catch {
    throw new InvalidError("Check the automation format and step lengths.");
  }

  const problem = graphProblem(flow);

  if (problem) throw new InvalidError(problem);
  const trigger = flow.nodes.map((n) => n.step).find(isTrigger);

  if (!trigger) throw new InvalidError("Choose a trigger.");

  return { flow, trigger };
}

function firstRun(trigger: Trigger, now: Date) {
  if (trigger.kind === "manual") return "";

  if ("event" in trigger) return now.toISOString();

  if (!isTimeZone(trigger.timezone)) throw new InvalidError("Choose a valid time zone.");
  const problem = cronProblem(trigger.cron, trigger.timezone, DEFAULT_BUS_LIMITS.minCronMinutes, now);

  if (problem) throw new InvalidError(problem);

  return nextCronRun(trigger.cron, trigger.timezone, now)?.toISOString() ?? "";
}

export async function listAutomations(core: GatewayCore, _request: ui.ListAutomationsRequest) {
  const { actions, options } = core[coreState];
  const rows = await actions.run(listFlows(options.userId));

  return create(ui.ListAutomationsResponseSchema, { automations: rows.map(present) });
}

export async function saveAutomation(core: GatewayCore, request: ui.SaveAutomationRequest) {
  const {
    actions,
    options: { userId },
  } = core[coreState];

  const { id, revision, enabled } = request;
  const name = request.name.trim();

  if (!name || name.length > 100) throw new InvalidError("Name the automation using up to 100 characters.");
  const { flow, trigger } = readGraph(request.graphJson);
  const graphJson = JSON.stringify(flow);
  const previous = id ? await actions.run(getFlow(userId, id)) : undefined;

  const reset =
    !previous ||
    previous.enabled !== enabled ||
    JSON.stringify(readGraph(previous.graphJson).trigger) !== JSON.stringify(trigger);

  const next = firstRun(trigger, new Date());

  if (enabled || previous?.graphJson !== graphJson) await checkTargets(core, flow);

  const saved = await actions.run(
    saveFlow(userId, { id, revision, name, enabled, graphJson }, reset, enabled ? next : ""),
  );

  return present(await actions.run(getFlow(userId, saved)));
}

export async function deleteAutomation(core: GatewayCore, request: ui.DeleteAutomationRequest) {
  const { actions, options } = core[coreState];
  await actions.run(deleteFlow(options.userId, request.id, request.revision));
}

interface Batch {
  events: FlowEvent[];
  cursor: string;
  nextRunAt: string;
  status: string;
}

export async function admitFlow(core: GatewayCore, row: FlowRow, flow: FlowGraph, batch: Batch) {
  const { actions, options } = core[coreState];
  const labels = batch.events.map((e) => [e.provider, e.key, e.event].filter(Boolean).join(" ").slice(0, 256));

  const ids = await actions.run(
    claimFlow(
      options.userId,
      row.id,
      row.revision,
      row.stateVersion,
      batch.cursor,
      batch.nextRunAt,
      batch.status,
      labels,
    ),
  );

  if (!ids) return false;

  for (const [index, event] of batch.events.entries()) await executeFlow(core, row.id, ids[index]!, flow, event);

  return true;
}

export async function runAutomation(core: GatewayCore, request: ui.RunAutomationRequest) {
  const {
    actions,
    options: { userId },
  } = core[coreState];

  const row = await actions.run(getFlow(userId, request.id));
  const { flow, trigger } = readGraph(row.graphJson);

  if (!row.enabled) throw new InvalidError("Enable this automation first.");

  if ("event" in trigger) throw new InvalidError("This automation runs when its trigger occurs.");
  const changed = "The automation changed. Refresh and try again.";

  if (row.revision !== request.revision) throw new InvalidError(changed);

  if (!(await admitFlow(core, row, flow, { ...row, events: [emptyEvent("manual")] }))) throw new InvalidError(changed);

  return present(await actions.run(getFlow(userId, row.id)));
}
