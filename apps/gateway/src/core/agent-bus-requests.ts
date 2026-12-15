import { pluginProposalsAvailable } from "../store/plugin-proposal.ts";
import { backgroundFailure } from "../background-failure.ts";
import { THREADS_DISABLED_REASON } from "../store/module-worker-commands.ts";
import { ACP_SECRETS_UNAVAILABLE, NotFound } from "../store/errors.ts";
import { ownerModuleEnabled, moduleDisabledMessage } from "../store/module-access.ts";
import { type JsonValue } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { type AgentToolCall, type AgentToolResult } from "@canopy/contracts";
import {
  authorizeBusCall,
  decodeAgentBusCall,
  isAgentBusTool,
  resolveSpawnTarget,
  type AgentBusCall,
  type SpawnResolution,
} from "@canopy/domain";
import { Result } from "effect";
import {
  AgentBusStore,
  GatewayStore,
  type BusCallRow,
  type CallSource,
  type ThreadRow,
  type TurnRow,
} from "../store/index.ts";
import {
  busState,
  canonicalBusCall,
  callerTarget,
  callerWithServiceTier,
  failure,
  ok,
  safeJson,
  STORES_ITS_CALL,
  targetsOf,
  type BusHost,
} from "./agent-bus-context.ts";
import type { AgentBus } from "./agent-bus.ts";
import { busExecute } from "./agent-bus-tools.ts";
import { readsWithoutObservation } from "./agent-bus-reads.ts";
import { busCancel } from "./agent-bus-cancellation.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import { sourceToolRefusal } from "./source-tool-refusal.ts";
import { isUuid } from "../store/agent-bus-queries.ts";
import { pluginProposalThread, PLUGIN_PROPOSAL_TURN_REQUIRED } from "../store/plugin-proposal-source.ts";

export interface BusRequestsMethods {
  handle(request: AgentToolCall, workerId?: string, connection?: WorkerConnection): Promise<AgentToolResult>;
}

export const busRequestsMethods: BusRequestsMethods = {
  /** `workerId`: the worker the call came from; it speaks only for its own threads (messages now reach other workers). */
  async handle(
    this: AgentBus,
    request: AgentToolCall,
    workerId?: string,
    connection?: WorkerConnection,
  ): Promise<AgentToolResult> {
    const supplied = toolSource(request);

    const calling = await this[busState].host
      .run(GatewayStore.use((s) => s.thread(supplied.threadId)))
      // Fail closed if the calling thread cannot be verified.
      .catch((cause: unknown) => {
        if (!(cause instanceof NotFound)) backgroundFailure("Could not verify the calling agent thread")(cause);
      });

    if (
      !calling ||
      (workerId !== undefined && calling.worker_id !== workerId) ||
      calling.owner_user_id !== this[busState].host.ownerUserId
    )
      return failure(request.callId, "Thread not found");

    if (request.cancelled) return busCancel(this, request, supplied, workerId);

    const proposal = request.toolName === "propose_plugin";

    if (
      proposal &&
      (!connection?.isOpen ||
        connection.workerId !== calling.worker_id ||
        !isUuid(supplied.callId) ||
        !isUuid(supplied.turnId) ||
        !pluginProposalThread(calling))
    )
      return failure(request.callId, PLUGIN_PROPOSAL_TURN_REQUIRED);

    if (proposal && !(await this[busState].host.run(pluginProposalsAvailable())))
      return failure(request.callId, "Plugin proposals are unavailable on this gateway.");

    if (
      calling.provider === "acp" &&
      (request.toolName === "request_secret" || request.toolName === "list_project_secrets")
    )
      return failure(request.callId, ACP_SECRETS_UNAVAILABLE);

    if (!(await this[busState].host.run(ownerModuleEnabled(calling.owner_user_id, "threads"))))
      return failure(request.callId, moduleDisabledMessage("threads"));

    if (calling.rewind_pending_id) return failure(request.callId, "This message has been rewound.");

    const stored = await this[busState].host.run(AgentBusStore.use((s) => s.storedCall(request.callId)));

    if (
      stored &&
      (stored.source_thread_id !== calling.id ||
        stored.tool !== request.toolName ||
        (proposal && stored.source_turn_id !== supplied.turnId))
    )
      return failure(request.callId, "Call not found");
    const replay = await previousCallResult(this[busState].host, calling.id, request.callId, stored);

    if (replay) return replay;

    if (request.toolName === "switch_worktree" && !supplied.turnId)
      return failure(request.callId, "Switch worktrees from the active turn.");

    const context = await bindToolSource(this[busState].host, supplied, stored);

    if (!context.ok) return failure(request.callId, context.reason);
    const { source, sourceTurn } = context;

    const refuse = (reason: string, args?: JsonValue | AgentBusCall["args"]) =>
      recordRefusal(this[busState].host, source, request.toolName, reason, proposal ? {} : args);

    if (
      proposal &&
      (sourceTurn?.status !== "running" || sourceTurn.trigger !== "user" || sourceTurn.input.humanAuthored !== true)
    )
      return refuse(PLUGIN_PROPOSAL_TURN_REQUIRED);

    const decoded = decodeAgentBusCall(request.toolName, request.argumentsJson);

    if (Result.isFailure(decoded))
      return refuse(decoded.failure, proposal ? undefined : safeJson(request.argumentsJson));
    const call = canonicalBusCall(decoded.success);
    const sourceProblem = sourceToolRefusal(calling, sourceTurn, call);

    if (sourceProblem) return refuse(sourceProblem, call.args);

    if (
      call.tool === "start_thread" &&
      call.args.pool_id &&
      (!connection?.isOpen ||
        connection.workerId !== calling.worker_id ||
        !isUuid(supplied.turnId) ||
        !isUuid(source.callId))
    )
      return refuse("A temporary worker requires an active turn on this thread’s worker.", call.args);

    const projectLease = call.tool === "request_secret" && !!call.args.project_secret;

    if (projectLease && (!supplied.turnId || supplied.turnId !== source.turnId))
      return refuse("A project secret requires the calling thread's current turn.", call.args);

    if (!proposal) {
      const linked = await runLinkedTool(
        this[busState].host,
        request,
        call,
        source,
        callerWithServiceTier(calling, sourceTurn),
      );

      if (linked) return linked.ok ? ok(request.callId, linked.result) : refuse(linked.reason, call.args);
    }

    return executeCall(this, {
      call,
      source,
      sourceTurn,
      calling,
      callId: request.callId,
      workerId,
      connection,
      refuse,
    });
  },
};

interface AuthorizedSource {
  call: AgentBusCall;
  source: CallSource;
  sourceTurn: TurnRow | undefined;
  calling: ThreadRow;
  callId: string;
  workerId: string | undefined;
  connection: WorkerConnection | undefined;
  refuse(reason: string, args?: JsonValue | AgentBusCall["args"]): Promise<AgentToolResult>;
}

async function executeCall(
  bus: AgentBus,
  { call, source, sourceTurn, calling, callId, workerId, connection, refuse }: AuthorizedSource,
): Promise<AgentToolResult> {
  const host = bus[busState].host;
  const projectLease = call.tool === "request_secret" && !!call.args.project_secret;

  // Where a subagent runs: resolved first, so the fork rule can judge it; a problem is reported after the
  // bus rules (a side thread hears that it cannot spawn at all, not that the model is wrong).
  let spawn: SpawnResolution | undefined;

  if (call.tool === "spawn_thread" && !call.args.role)
    spawn = resolveSpawnTarget(call.args, callerTarget(calling, sourceTurn), await host.spawnInstances(calling));

  const { caller, facts } = await host.run(
    AgentBusStore.use((s) =>
      s.facts({
        source,
        targetIds: targetsOf(call),
        matchAudience: ["send_message", "schedule_wakeup", "schedule_recurring"].includes(call.tool),
        ...(spawn?.ok && { spawnTarget: spawn.target }),
        ...(call.tool === "answer_interaction" && { interactionId: call.args.request_id }),
        ...(call.tool === "cancel_schedule" && { scheduleId: call.args.schedule_id }),
        ...((call.tool === "schedule_wakeup" || call.tool === "schedule_recurring") && {
          scheduleThreadId: call.args.thread_id ?? source.threadId,
        }),
      }),
    ),
  );

  if (workerId !== undefined && caller.worker_id !== workerId) return failure(callId, "Thread not found");

  const decision = authorizeBusCall(call, facts);

  if (!decision.allowed) return refuse(decision.reason, call.args);

  if (spawn && !spawn.ok) return refuse(spawn.reason, call.args);
  const hops = decision.hops ?? facts.callerHops + 1;

  try {
    const target = spawn?.ok ? spawn.target : callerTarget(caller, sourceTurn);

    let result =
      call.tool === "propose_plugin"
        ? await host.proposePlugin(source, caller, call.args, connection)
        : await busExecute(bus, call, source, caller, hops, target, connection);

    if (host.extend && !(caller.memory_audience && call.tool === "list_threads"))
      result = await host.extend(call, caller, result);

    if (!STORES_ITS_CALL.has(call.tool)) {
      const recorded = projectLease || call.tool === "read_provider_history" ? {} : result;
      await host.run(
        AgentBusStore.use((s) =>
          s.recordCall({ source, tool: call.tool, args: call.args, ok: true, result: recorded }),
        ),
      );
    }

    if (
      !readsWithoutObservation(call, source.threadId) &&
      ["get_thread", "read_thread", "wait_threads", "interrupt_thread", "close_thread"].includes(call.tool)
    )
      await host.inputsChanged(source.threadId);

    return ok(callId, result);
  } catch (error) {
    // A concurrent duplicate of a spawn/send may have stored it first.
    const again = await host.run(AgentBusStore.use((s) => s.storedCall(callId)));

    if (
      !projectLease &&
      !readsWithoutObservation(call, source.threadId) &&
      call.tool !== "read_provider_history" &&
      again?.status === "completed" &&
      again.source_thread_id === calling.id &&
      (call.tool !== "propose_plugin" || again.source_turn_id === source.turnId) &&
      again.tool === call.tool
    )
      return ok(callId, again.result ?? {});

    const reason =
      error instanceof Error && (error.name === "Invalid" || error.name === "NotFound")
        ? error.message
        : "the call failed on the gateway";

    if (reason === "the call failed on the gateway") console.error("agent bus", call.tool, error);

    return refuse(reason, call.args);
  }
}

async function previousCallResult(host: BusHost, threadId: string, callId: string, stored?: BusCallRow) {
  if (!stored) return;

  const storedTurn = stored.source_turn_id;

  if (storedTurn) {
    const [turn] = await host.run(GatewayStore.use((s) => s.turnsOf(threadId, [storedTurn])));

    if (turn?.rewind_id) return failure(callId, "This message has been rewound.");
  }

  if (stored.status === "requested" || stored.tool === "read_provider_history") return;

  // Own transcripts and message pages have no stored result. Reauthorize and read the current, visible revision.
  if (stored.tool === "read_thread" && stored.status === "completed" && stored.result === null) return;

  if (stored.status === "completed" && ["ask_user", "request_secret"].includes(stored.tool)) return;

  return stored.status === "completed" ? ok(callId, stored.result ?? {}) : failure(callId, stored.error ?? "failed");
}

async function recordRefusal(
  host: BusHost,
  source: CallSource,
  tool: string,
  reason: string,
  args: JsonValue | AgentBusCall["args"] = {},
) {
  // A failed audit write must not hide the refusal.
  if (isAgentBusTool(tool)) {
    await host
      .run(AgentBusStore.use((s) => s.recordCall({ source, tool, args, ok: false, error: reason })))
      .catch((cause: unknown) => console.error("agent bus: refused call not recorded", cause));
  }

  return failure(source.callId, reason);
}

async function runLinkedTool(
  host: BusHost,
  request: AgentToolCall,
  call: AgentBusCall,
  source: CallSource,
  caller: ThreadRow,
) {
  try {
    const result = await host.linked?.({ ...request, turnId: source.turnId }, call, caller);

    if (result === undefined) return;
    await host.run(
      AgentBusStore.use((s) =>
        s.recordCall({
          source,
          tool: call.tool,
          args: call.args,
          ok: true,
          ...(!readsWithoutObservation(call, source.threadId) && { result }),
          observedTurnIds: [],
        }),
      ),
    );

    return { ok: true, result } as const;
  } catch (error) {
    const reason =
      error instanceof Error && error.name === "ConnectError"
        ? error.message
        : "Linked agent action rejected or unavailable";

    return { ok: false, reason } as const;
  }
}

async function bindToolSource(host: BusHost, supplied: CallSource, stored: BusCallRow | undefined) {
  const sourceTurn = await host.run(AgentBusStore.use((s) => s.contextTurn(supplied.threadId)));
  const renewing = stored && ["ask_user", "request_secret"].includes(stored.tool);
  const contextId = renewing ? stored.source_turn_id : sourceTurn?.id;

  if (!renewing && supplied.turnId && supplied.turnId !== contextId)
    return { ok: false, reason: "This tool call is outside the current turn context." } as const;

  if (sourceTurn?.interrupt_reason === THREADS_DISABLED_REASON && supplied.turnId && !renewing)
    return { ok: false, reason: "This turn stopped when Threads was turned off." } as const;

  return { ok: true, sourceTurn, source: { ...supplied, turnId: contextId ?? "" } } as const;
}

function toolSource(request: AgentToolCall): CallSource {
  return {
    callId: request.callId.toLowerCase(),
    threadId: request.threadId.toLowerCase(),
    turnId: request.turnId.toLowerCase(),
    itemId: request.itemId,
    ...(request.expiresAt && { expiresAt: timestampDate(request.expiresAt) }),
  };
}
