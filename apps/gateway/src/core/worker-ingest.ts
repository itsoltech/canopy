import { recordRoomEvent } from "../bot-rooms/harness-events.ts";
import type { ThreadEvent } from "@canopy/contracts";
import type { IngestObservation } from "../diagnostics/ingest.ts";
import { sqlErrorCode } from "../store/event-quarantine.ts";
import { Ingest, type IngestResult } from "../store/index.ts";
import type { IngestFallback } from "../store/ingest-outcomes.ts";
import { isUuid } from "../store/uuid.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import { coreLog } from "./core-broadcast.ts";
import { coreState, describeError } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { applyIngestEffects } from "./post-ingest-effects.ts";

/**
 * Stores a batch of worker events (docs/durability.md, "Skutki po zapisie zdarzeń"). A failure before the commit
 * keeps the journal and returns a retry code; after the commit, EventAck goes out and the effects never fail the
 * batch. A code is still returned when an acknowledgement did not reach the transport: the retry finds the events
 * stored and acknowledges them again.
 */
export async function coreIngest(
  hostContext: GatewayCore,
  connection: WorkerConnection,
  incoming: ThreadEvent[],
  fallback?: IngestFallback,
): Promise<string | undefined> {
  const observation = hostContext.diagnostics.ingest.start(connection, incoming);

  try {
    let stored: Awaited<ReturnType<typeof storeReceived>>;

    try {
      stored = await storeReceived(hostContext, connection, incoming, observation, fallback);
    } catch {
      // Enrichment and bot persistence failures also retain the journal and use the per-thread retry lane.
      for (const threadId of new Set(incoming.map((event) => event.threadId)))
        notStored(hostContext, connection, threadId, fallback);

      return "58000";
    }

    const { events, result, botsAcknowledged } = stored;

    if (!result) return botsAcknowledged ? undefined : "58000";
    const acknowledged = await acknowledge(hostContext, connection, events, result, observation, fallback);

    // Committed: effects never fail the ingest (a retry finds the events stored and would skip them).
    await applyIngestEffects(hostContext, connection.workerId, result.stored);
    const failure = result.failedThreads[0];

    if (failure) return sqlErrorCode(failure.error) ?? "58000";

    return acknowledged && botsAcknowledged ? undefined : "58000";
  } finally {
    observation?.finish();
  }
}

/** Bot events, enrichment and the durable write. Throws only when the regular events were not committed. */
async function storeReceived(
  hostContext: GatewayCore,
  connection: WorkerConnection,
  incoming: ThreadEvent[],
  observation: IngestObservation | undefined,
  fallback?: IngestFallback,
): Promise<{ events: ThreadEvent[]; result?: IngestResult; botsAcknowledged: boolean }> {
  const journalId = connection.hello.journalId;
  const bots = await ingestBotEvents(hostContext, connection, journalId, incoming, observation);
  const events = bots.threads;

  if (events.length === 0) return { events, botsAcknowledged: bots.acknowledged };
  await hostContext.connectors.enrich(events);

  const result = await hostContext[coreState].actions.run(
    Ingest.use((i) => i.ingest(connection.workerId, journalId, events, fallback)),
  );

  return { events, result, botsAcknowledged: bots.acknowledged };
}

/** EventAck after the commit; false when an acknowledgement did not reach the transport. */
async function acknowledge(
  hostContext: GatewayCore,
  connection: WorkerConnection,
  events: ThreadEvent[],
  result: IngestResult,
  observation: IngestObservation | undefined,
  fallback?: IngestFallback,
): Promise<boolean> {
  const accepted = new Map<string, bigint>();

  for (const [threadId, ackSeq] of result.acks)
    if (await sendAck(hostContext, connection, threadId, ackSeq)) accepted.set(threadId, ackSeq);

  observation?.ack(accepted, result.stored.filter((stored) => !stored.interaction).length);

  if (result.unknownThreads.length) releaseUnknownEvents(hostContext, connection, events, result.unknownThreads);

  for (const outcome of result.outcomes) {
    coreLog(
      hostContext,
      `worker events ${outcome.kind}: worker ${connection.workerId} thread ${outcome.threadId} count ${outcome.count} reason ${outcome.reason}`,
    );
    hostContext.diagnostics.collector.measure(outcome.kind === "dropped" ? 42 : 43, outcome.count);
  }

  for (const { threadId } of result.failedThreads) notStored(hostContext, connection, threadId, fallback);

  return accepted.size === result.acks.size;
}

/** EventAck of committed events; false (logged) when the link refused or failed to take it. */
async function sendAck(
  hostContext: GatewayCore,
  connection: WorkerConnection,
  threadId: string,
  ackSeq: bigint,
): Promise<boolean> {
  let reason = "the worker link is closed";
  let accepted = false;

  try {
    accepted = await connection.write({ case: "eventAck", value: { threadId, ackSeq } });
  } catch (cause) {
    reason = describeError(cause);
  }

  if (!accepted)
    coreLog(
      hostContext,
      `worker events stored but not acknowledged: worker ${connection.workerId} thread ${threadId}: ${reason}`,
    );

  return accepted;
}

function notStored(
  hostContext: GatewayCore,
  connection: WorkerConnection,
  threadId: string,
  fallback?: IngestFallback,
) {
  coreLog(
    hostContext,
    `worker events not stored: worker ${connection.workerId} thread ${threadId} reason ${fallback ? "quarantine_unavailable" : "retry_pending"}`,
  );
  hostContext.diagnostics.collector.measure(41, 1);
}

function releaseUnknownEvents(
  hostContext: GatewayCore,
  connection: WorkerConnection,
  events: ThreadEvent[],
  ids: readonly string[],
) {
  const unknown = new Set(ids);

  for (const event of events)
    if (unknown.has(event.threadId)) connection.finishedIngest(event.threadId, event.journalSeq);

  for (const id of unknown)
    coreLog(hostContext, `events for unknown thread ${id} kept on worker ${connection.workerId}`);
}

/** Bot turn events are stored by BotStore and acknowledged one by one; the rest are returned for Ingest. */
async function ingestBotEvents(
  host: GatewayCore,
  connection: WorkerConnection,
  journalId: string,
  events: ThreadEvent[],
  observation: IngestObservation | undefined,
) {
  const { workerId } = connection;
  const turnIds = new Set<string>();

  for (const { turnId } of events) if (isUuid(turnId)) turnIds.add(turnId.toLowerCase());

  // Bot harness assignments commit before the worker receives its command. One read avoids
  // reserving the SQLite writer for every regular thread event. Bot persistence still rechecks the assignment.
  const {
    actions,
    options: { userId: owner },
  } = host[coreState];

  const candidates = turnIds.size ? await host.bots.run((s) => s.harnessEventTurns(workerId, owner, [...turnIds])) : [];
  const byTurn = new Map(candidates.map((row) => [row.turn_id, row]));
  const threads: ThreadEvent[] = [];
  let acknowledged = true;

  for (const event of events) {
    const { turnId, threadId } = event;

    const assignment = byTurn.get(turnId.toLowerCase());

    // Keep the existing quarantine path for IDs outside the canonical wire format.
    const possibleBot =
      turnId && (!isUuid(turnId) || !isUuid(threadId) || assignment?.bot_id === threadId.toLowerCase());

    const handled =
      assignment?.source === "room" && assignment.bot_id === threadId
        ? await actions.run(recordRoomEvent(owner, workerId, journalId, event))
        : possibleBot && (await host.bots.run((s) => s.harnessEvent(workerId, journalId, event)));

    if (!handled) {
      threads.push(event);
      continue;
    }

    // Committed by BotStore: a failed acknowledgement is retried, never reported as an unstored event.
    const sent = await sendAck(host, connection, event.threadId, event.journalSeq);
    acknowledged &&= sent;

    if (event.body.case === "turnStarted" || event.body.case === "turnFinished") host.feeds.nudge();

    // BotStore's boolean includes replayed events; only regular ingest exposes newly stored counts.
    if (sent) observation?.ack(new Map([[event.threadId, event.journalSeq]]), 0);
  }

  return { threads, acknowledged };
}
