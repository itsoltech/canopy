import { detachDatabaseScope } from "../database-runner.ts";
import { isTaskListItem } from "@canopy/domain/task-list";
import type { StoredEvent } from "../store/ingest.ts";
import { coreBroadcastThread, coreBroadcastTurn, coreLog } from "./core-broadcast.ts";
import { coreState, describeError, SETTLE_TURN_ENDED, steerOf } from "./core-context.ts";
import { coreDeliver } from "./core-commands.ts";
import { coreBroadcastGoal } from "./core-goals.ts";
import { corePublishInteraction } from "./core-interactions.ts";
import { corePublishSteer } from "./core-messages.ts";
import { coreAutoTitle } from "./core-titles.ts";
import { titleContext } from "./thread-titles.ts";
import { coreSettle, publishStoredEvent } from "./core-work-loop.ts";
import type { GatewayCore } from "./core.ts";
import { settleTurnPermissions } from "./live-turn-permissions.ts";
import { publishShellInput, repairPlanOf } from "./thread-repair.ts";
import { threadRepairs } from "./thread-repairs.ts";
import { coreTurnLogin } from "./turn-logins.ts";
import { permissionsChanged } from "./turn-permission-state.ts";

/** Diagnostics counter of threads whose post-ingest effects failed (packages/domain metrics). */
const POST_INGEST_EFFECT_FAILURES = 52;

/** Runs effects one by one; a failed step is recorded and the next one still runs. */
class EffectSteps {
  readonly failures: unknown[] = [];

  async run<A>(effect: () => A | PromiseLike<A>): Promise<void> {
    try {
      await effect();
    } catch (error) {
      this.failures.push(error);
    }
  }
}

/**
 * The effects of events that are already committed and acknowledged: live updates, settling, the queue, agent bus
 * reports and notes. They never fail the ingest (a retry would find every event stored and skip them). A thread
 * whose effects failed is logged and gets a targeted repair from the database (core/thread-repairs.ts).
 */
export async function applyIngestEffects(
  core: GatewayCore,
  workerId: string,
  stored: readonly StoredEvent[],
): Promise<void> {
  const threads = new Map<string, StoredEvent[]>();

  for (const event of stored) {
    const events = threads.get(event.threadId);

    if (events) events.push(event);
    else threads.set(event.threadId, [event]);
  }

  for (const [threadId, events] of threads) {
    const steps = new EffectSteps();
    await threadEffects(core, steps, workerId, threadId, events);

    if (!steps.failures.length) continue;
    coreLog(
      core,
      `post-ingest effects failed: worker ${workerId} thread ${threadId} steps ${steps.failures.length}, repair scheduled: ${describeError(steps.failures[0])}`,
    );
    core.diagnostics.collector.measure(POST_INGEST_EFFECT_FAILURES, 1);
    threadRepairs(core).schedule(threadId, repairPlanOf(events));
  }
}

async function threadEffects(
  core: GatewayCore,
  steps: EffectSteps,
  workerId: string,
  threadId: string,
  events: readonly StoredEvent[],
): Promise<void> {
  let touched = false;
  let goal = false;
  let speech = "";

  for (const stored of events) {
    // Speech can arrive before, during or without a delegated turn. Only use the finalized transcript.
    const { body, turnId } = stored.event;
    const item = body.case === "itemCompleted" && !turnId ? body.value.item : undefined;

    if (!speech && !item?.parentItemId && item?.content.case === "userMessage" && item.content.value.voiceTranscript)
      speech = titleContext({ text: item.content.value.text });

    if (stored.initialGoal) void coreDeliver(core, workerId, stored.initialGoal);
    const interaction = stored.interaction;

    if (interaction) {
      await steps.run(async () => {
        await corePublishInteraction(core, interaction, stored);
        await core.bus.onInteraction(interaction);
      });
      continue;
    }

    await steps.run(() => publishStoredEvent(core, threadId, stored));
    const changes = await eventEffects(core, steps, stored);
    touched ||= changes.touched;
    goal ||= changes.goal;
  }

  if (goal) await steps.run(() => coreBroadcastGoal(core, threadId));
  const finished = events.flatMap(({ event }) => (event.body.case === "turnFinished" ? [event] : []));

  // A turn ended: what it left open is closed (the worker's own reconciliation came before its turn_finished).
  if (finished.length) await steps.run(() => coreSettle(core, threadId, SETTLE_TURN_ENDED, { publishThread: false }));

  if (speech) coreAutoTitle(core, threadId, speech);

  if (finished.length || speech) core.worktrees.nameBranchFromConversation(threadId);

  if (touched) {
    await steps.run(() => coreBroadcastThread(core, threadId));
    await steps.run(() => core.pump(threadId));
  }

  for (const event of finished) {
    await steps.run(() => core.bus.onTurnFinished(event.turnId));

    // Reads the account on the worker again: never holds up ingestion.
    if (event.body.case === "turnFinished") {
      const value = event.body.value;
      void detachDatabaseScope(() => coreTurnLogin(core, workerId, threadId, value));
    }
  }

  // A background task ended (its note waits) or a turn started (notes that wait for one can join it).
  const started = events.some(({ event }) => event.body.case === "turnStarted");

  const notes = events.some(
    ({ event: { body } }) =>
      body.case === "turnStarted" ||
      (body.case === "itemCompleted" && body.value.item?.content.case === "backgroundTask"),
  );

  if (notes) await steps.run(() => core.backgroundTasks.attempt(threadId));

  // Process watchdogs on background tasks evaluate output deltas and task completion.
  await steps.run(() => core.watchdogs.observeEvents(threadId, events));

  // CI check notes and watchdog notes waiting for a turn can join one that started.
  if (started) {
    await steps.run(() => core.github.checkWatches.attempt(threadId));
    await steps.run(() => core.watchdogs.attempt(threadId));
  }
}

/** One stored event's own effects; returns whether the thread header or its goal changed. */
async function eventEffects(core: GatewayCore, steps: EffectSteps, stored: StoredEvent) {
  const { threadId, event, projectTurnId, advisorFollowupTurnId } = stored;
  const body = event.body;
  let touched = false;

  if (body.case === "turnPermissionsChanged") {
    await steps.run(async () => {
      permissionsChanged(core[coreState].options.runtime);
      await coreBroadcastTurn(core, threadId, event.turnId);
    });
    await steps.run(() => settleTurnPermissions(core, threadId, event.turnId));
    touched = true;
  }

  if (
    body.case === "threadReady" ||
    body.case === "turnStarted" ||
    body.case === "turnFinished" ||
    body.case === "itemCompleted"
  )
    await steps.run(() => core.github.detection.request(threadId));

  if (body.case === "shellInputPrepared") await steps.run(() => publishShellInput(core, threadId, body.value.inputId));

  if (projectTurnId) await steps.run(() => coreBroadcastTurn(core, threadId, projectTurnId));

  if (advisorFollowupTurnId) await steps.run(() => coreBroadcastTurn(core, threadId, advisorFollowupTurnId));

  if (body.case === "turnStarted" || body.case === "turnFinished") {
    const phase = body.case === "turnStarted" ? "started" : "finished";
    await steps.run(() => coreBroadcastTurn(core, threadId, event.turnId, phase));
  }

  // Turns this event moved out of a provider-limit wait.
  for (const turnId of stored.quotaTurnIds ?? []) await steps.run(() => coreBroadcastTurn(core, threadId, turnId));

  if (
    body.case === "threadReady" ||
    body.case === "turnStarted" ||
    body.case === "turnFinished" ||
    body.case === "activity" ||
    advisorFollowupTurnId ||
    (body.case === "usageUpdated" && Boolean(body.value.contextUsage))
  )
    touched = true;

  // Thread.goal_status follows goals.
  const goal = body.case === "goalState";

  if (goal) {
    touched = true;

    if (event.turnId) await steps.run(() => coreBroadcastTurn(core, threadId, event.turnId));
  }

  // Thread.tasks follows checklist items (update_tasks, harness plans and todo lists).
  if (
    (body.case === "itemStarted" || body.case === "itemCompleted") &&
    body.value.item &&
    (body.value.item.content.case === "backgroundTask" || isTaskListItem(body.value.item))
  )
    touched = true;
  // A steer entered its turn (user_message with its id) or never did (steer_dropped: queued by pump).
  const steerId = steerOf(event);

  if (steerId) {
    await steps.run(() => corePublishSteer(core, steerId, body.case === "itemCompleted"));
    touched = true;
  }

  return { touched, goal };
}
