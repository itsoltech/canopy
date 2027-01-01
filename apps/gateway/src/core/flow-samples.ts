import type { FlowEvent, Trigger } from "@canopy/domain/automations";
import { readThreadSamples } from "../store/flow-threads.ts";
import { isUuid } from "../store/uuid.ts";
import { coreState, InvalidError } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { createFlowIssues } from "./flow-issues.ts";
import { createFlowPulls } from "./flow-pulls.ts";
import { threadEvent } from "./flow-threads.ts";

const limit = 20;

const failures = {
  issue: "Canopy couldn’t load examples. Check the project’s connections in Issues.",
  pull: "Canopy couldn’t load examples. Check the project’s GitHub access in Pull requests.",
  thread: "Canopy couldn’t load thread examples. Check the selected project.",
};

async function snapshot(core: GatewayCore, trigger: Extract<Trigger, { projectId: string }>, signal: AbortSignal) {
  if (trigger.kind === "thread") {
    const { actions, options } = core[coreState];
    const rows = await actions.run(readThreadSamples(options.userId, trigger.projectId, limit), { signal });

    return rows.map((row) => threadEvent(trigger.event, row));
  }

  // Keep the runner's source caches, pending refreshes and cursors independent of previews.
  if (trigger.kind === "issue") {
    const issues = createFlowIssues(core);

    try {
      return await issues.samples(trigger, signal, limit);
    } finally {
      await issues.dispose();
    }
  }

  const pulls = createFlowPulls(core);

  try {
    return await pulls.samples(trigger, signal, limit);
  } finally {
    await pulls.dispose();
  }
}

export async function flowSamples(core: GatewayCore, trigger: Trigger, signal: AbortSignal): Promise<FlowEvent[]> {
  signal.throwIfAborted();

  if (!("projectId" in trigger) || !isUuid(trigger.projectId))
    throw new InvalidError("Choose a project on this computer.");

  const events = await snapshot(core, trigger, signal).catch(() => undefined);
  signal.throwIfAborted();

  if (!events) throw new InvalidError(failures[trigger.kind]);

  return events;
}
