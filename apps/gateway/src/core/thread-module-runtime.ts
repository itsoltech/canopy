import {
  resumedThreadIds,
  claimResumedGoal,
  readQueueAdmission,
  lockThreadsModule,
} from "../store/thread-module-admission.ts";
import type { ThreadRow } from "../store/index.ts";
import { moduleDisabledMessage } from "../store/module-access.ts";
import { coreState, InvalidError } from "./core-context.ts";
import { coreBroadcastGoal, resumeHarnessGoal } from "./core-goals.ts";
import type { GatewayCore } from "./core.ts";
import { redeliverWorkerCleanup } from "./worker-cleanup-delivery.ts";

/** Acquire before taking any thread/goal locks in a command admission transaction. */
export function requireThreadModule(core: GatewayCore) {
  const { actions, options } = core[coreState];

  return actions.run(lockThreadsModule(options.userId)).then((enabled) => {
    if (!enabled) throw new InvalidError(moduleDisabledMessage("threads"));
  });
}

/** Small admission read for both idle threads and turns already in flight. */
export function queueAdmissionState(core: GatewayCore, threadId: string) {
  const { actions, options } = core[coreState];

  return actions.run(readQueueAdmission(options.userId, threadId));
}

/** The claim and harness command commit together. Native cleanup must finish before resuming the evaluator. */
export async function resumeModuleGoal(core: GatewayCore, thread: ThreadRow) {
  const { actions } = core[coreState];
  await actions.transaction(async () => {
    const goal = await actions.run(claimResumedGoal(thread));

    if (!goal) return;

    if (!goal.queued) await resumeHarnessGoal(core, thread, goal.resumed);
    actions.defer(() => coreBroadcastGoal(core, thread.id));
  });
}

/** Also runs during startup recovery if the gateway stopped just after committing the setting. */
export async function pumpResumedThreads(core: GatewayCore) {
  const { actions, options } = core[coreState];

  const rows = await actions.run(resumedThreadIds(options.userId));

  for (const row of rows) await core.pump(row.id);
}

export async function reconcileThreadModule(core: GatewayCore, enabled: boolean) {
  await redeliverWorkerCleanup(core);

  if (enabled) await pumpResumedThreads(core);
}
