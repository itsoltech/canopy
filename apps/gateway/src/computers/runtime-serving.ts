import { type DescMethod, type Message } from "@bufbuild/protobuf";

import { Code, ConnectError } from "@connectrpc/connect";

import { computerLink as link } from "@canopy/contracts";

import {
  AGENT_BUS,
  MOVE_ITEMS,
  RELAY,
  REMOTE_APP_UPDATE,
  REMOTE_THREADS,
  THREAD_MIRROR,
  THREAD_MIRROR_DELTA,
  THREAD_RANGES,
  THREAD_WATCH_LIVENESS,
  THREAD_WATCH_COALESCE,
} from "@canopy/domain/computers";

import { linkedMessage, MOVE_METHODS, UPDATE_METHODS, type RelayRoute } from "./remote.ts";
import { moduleDisabledMessage } from "../store/module-access.ts";
import { botFeature, fileHighlightDraft } from "./remote-policy.ts";

import { RELAY_METHODS, relayCallback } from "./relay.ts";

import { computersState, type Connection } from "./runtime-context.ts";
import { computersRelayChannel } from "./runtime-remote.ts";
import type { LinkedComputers } from "./runtime.ts";
import { serveConfigBlob } from "./runtime-blobs.ts";
import { publishMirrorInstances } from "./mirror-instance-ids.ts";
import { serveConfig } from "./runtime-config.ts";
import { publishThreadWatch } from "./thread-watch-publish.ts";
import { ui } from "@canopy/contracts";
import { keyedCliInstall, supportsCliInstall, supportsGuardedCli } from "./cli-access.ts";
import { automationGrantFeature, supportsAutomationGrant } from "./capabilities.ts";
import { configAllowed } from "./runtime-config.ts";
import { watchTiming } from "./watch-liveness.ts";
import { readThreadRange } from "./range-source.ts";
import { requireAgentOrigin, requireLinkedAnswerAudience } from "./agents-audience.ts";
import { serveUsageBuckets } from "./usage-serving.ts";
import type { ComputerDiagnostics } from "./ports.ts";

function automationSignal(
  hostContext: LinkedComputers,
  nodeId: string,
  connection: Connection,
  request: Message,
  signal: AbortSignal,
  route?: RelayRoute,
) {
  const grantFeature = automationGrantFeature(request);

  if (grantFeature) {
    if (
      route?.targetNodeId ||
      route?.originNodeId ||
      route?.relayHops ||
      !configAllowed(hostContext, nodeId, connection) ||
      !connection.configAccess
    )
      throw new ConnectError(
        "Bot automation requires a direct link with Share configuration enabled.",
        Code.PermissionDenied,
      );

    if (
      !supportsAutomationGrant(grantFeature, connection.capabilities) ||
      !supportsAutomationGrant(grantFeature, new Set(hostContext.hello().capabilities))
    )
      throw new ConnectError("Update both computers to use automation in bot chat.", Code.FailedPrecondition);
    signal = AbortSignal.any([signal, connection.configAccess.signal]);
  }

  return signal;
}

// ------------------------------------------------------------------ stage 2: remote threads

/** A direct caller may request one relay leg. Only the relay can attest an
 * origin, and an attested request can only execute at this receiving home. */
export async function* computersServeRemote(
  hostContext: LinkedComputers,
  nodeId: string,
  connection: Connection,
  method: DescMethod,
  request: Message,
  signal: AbortSignal,
  route?: RelayRoute,
): AsyncGenerator<Message> {
  requireAgentOrigin(
    connection,
    method,
    request,
    Boolean(route?.targetNodeId || route?.originNodeId || route?.relayHops),
  );

  signal = automationSignal(hostContext, nodeId, connection, request, signal, route);

  if (keyedCliInstall(method, request)) {
    if (
      route?.targetNodeId ||
      route?.originNodeId ||
      route?.relayHops ||
      !configAllowed(hostContext, nodeId, connection)
    )
      throw new ConnectError(
        "CLI updates require a direct link with Share configuration enabled.",
        Code.PermissionDenied,
      );

    if (!supportsCliInstall(hostContext, connection, linkedMessage(ui.InstallCliRequestSchema, request).upgradeOnly))
      throw new ConnectError("Update both computers to manage this CLI.", Code.FailedPrecondition);

    if (connection.configAccess) signal = AbortSignal.any([signal, connection.configAccess.signal]);
  } else if (
    method.name === "InstallCli" &&
    linkedMessage(ui.InstallCliRequestSchema, request).upgradeOnly &&
    (route?.targetNodeId || route?.originNodeId || route?.relayHops || !supportsGuardedCli(hostContext, connection))
  ) {
    throw new ConnectError("Update Canopy on this computer, then retry Update all.", Code.FailedPrecondition);
  }

  if (method.parent.typeName === link.UsageService.typeName) {
    if (route?.targetNodeId || route?.originNodeId || route?.relayHops)
      throw new ConnectError("Usage statistics require a direct link", Code.PermissionDenied);
    yield await serveUsageBuckets(hostContext, nodeId, connection, method, request);

    return;
  }

  if (fileHighlightDraft(method, request) && (route?.targetNodeId || route?.originNodeId || route?.relayHops))
    throw new ConnectError(
      "Preview changes requires a direct connection to the thread's computer.",
      Code.PermissionDenied,
    );

  if (
    ["ResetDiagnosticsCounters", "ControlHomeDiagnosticsTrace", "ExportHomeDiagnosticsTrace"].includes(method.name) &&
    (route?.targetNodeId || route?.originNodeId || route?.relayHops)
  )
    throw new ConnectError("Diagnostics control requires a direct link", Code.PermissionDenied);

  if (!route?.targetNodeId) {
    if (route?.originNodeId || route?.relayHops) throw new ConnectError("Invalid relay envelope", Code.InvalidArgument);
    yield* computersServeHome(hostContext, nodeId, connection, method, request, signal);

    return;
  }

  if (
    !hostContext.hello().capabilities.includes(RELAY) ||
    !connection.capabilities?.has(RELAY) ||
    !RELAY_METHODS.has(method.name)
  )
    throw new ConnectError("This action cannot be relayed", Code.PermissionDenied);

  if (route.relayHops === 1) {
    if (
      route.targetNodeId !== hostContext[computersState].identity.node_id ||
      !/^[a-f0-9]{64}$/.test(route.originNodeId) ||
      [nodeId, hostContext[computersState].identity.node_id].includes(route.originNodeId)
    )
      throw new ConnectError("Relay hop limit reached or loop detected", Code.PermissionDenied);
    const origin = hostContext.relay.entries.get(route.originNodeId);

    if (
      !origin ||
      origin.via_node_id !== nodeId ||
      !computersRelayChannel(hostContext, nodeId) ||
      (origin.relay_role === "home" && !relayCallback(method, request))
    )
      throw new ConnectError("Origin is not shared through this relay", Code.PermissionDenied);
    yield* hostContext.relay.guard(
      () =>
        hostContext.relay.entries.get(route.originNodeId)?.via_node_id === nodeId &&
        (hostContext.relay.entries.get(route.originNodeId)?.relay_role !== "home" || relayCallback(method, request)) &&
        Boolean(computersRelayChannel(hostContext, nodeId)),
      signal,
      (s) => computersServeHome(hostContext, route.originNodeId, connection, method, request, s),
    );

    return;
  }

  if (
    route.relayHops !== 0 ||
    route.originNodeId ||
    [nodeId, hostContext[computersState].identity.node_id].includes(route.targetNodeId)
  )
    throw new ConnectError("Relay hop limit reached or loop detected", Code.PermissionDenied);
  const target = route.targetNodeId;

  if (!(await hostContext.store.hasPeer(target)))
    throw new ConnectError("Relay targets must be direct partners (one hop)", Code.PermissionDenied);
  const callback = relayCallback(method, request);

  let feature = botFeature(method, request) ?? (method.name === "WatchThreadMirror" ? THREAD_MIRROR : REMOTE_THREADS);

  if (method.name === "ReadDiagnosticsSnapshot") feature = "diagnostics_v1";

  if (method.name === "CollectHomeDiagnosticsLogs") feature = "diagnostics_logs_v1";

  if (method.name === "CallAgentBus") feature = AGENT_BUS;

  if (!supportsAction(method, feature, connection, hostContext.capabilities(target)))
    throw new ConnectError("All computers need an update for this linked action", Code.FailedPrecondition);

  const allowed = () =>
    hostContext.relay.allowed(nodeId, target) || (callback && hostContext.relay.allowed(target, nodeId));

  if (!allowed()) throw new ConnectError("Share onward is not enabled for this computer", Code.PermissionDenied);
  const remote = computersRelayChannel(hostContext, target);

  if (!remote) throw await hostContext.unavailable(target);
  yield* hostContext.relay.guard(
    () =>
      allowed() &&
      Boolean(computersRelayChannel(hostContext, nodeId)) &&
      Boolean(computersRelayChannel(hostContext, target)),
    signal,
    (s) => remote.call(method, request, s, { targetNodeId: target, originNodeId: nodeId, relayHops: 1 }),
  );
}

function supportsAction(method: DescMethod, feature: string, connection: Connection, capabilities: readonly string[]) {
  const supported = (name: string) => connection.capabilities?.has(name) && capabilities.includes(name);

  return supported(feature) && (method.name !== "ListBotDelegatedThreads" || supported(REMOTE_THREADS));
}

export async function* computersServeHome(
  hostContext: LinkedComputers,
  nodeId: string,
  connection: Connection,
  method: DescMethod,
  request: Message,
  signal: AbortSignal,
): AsyncGenerator<Message> {
  if (DIAGNOSTICS_METHODS.has(method.name)) {
    yield* serveDiagnostics(hostContext, nodeId, connection, method, request, signal);

    return;
  }

  if (method.parent.typeName === link.ConfigSyncService.typeName) {
    yield* serveConfiguration(hostContext, nodeId, connection, method, request, signal);

    return;
  }

  if (UPDATE_METHODS.has(method.name)) {
    const updates = hostContext.options.updates;

    if (
      !updates ||
      !hostContext.hello().capabilities.includes(REMOTE_APP_UPDATE) ||
      !connection.capabilities?.has(REMOTE_APP_UPDATE) ||
      hostContext.relay.entries.has(nodeId)
    )
      throw new ConnectError("Both computers need an update for remote app updates", Code.Unimplemented);
    yield await updates(nodeId, method, request);

    return;
  }

  if (!hostContext.options.serve) throw new ConnectError("Thread sharing unavailable", Code.Unimplemented);

  if (MOVE_METHODS.has(method.name)) {
    if (!hostContext.moves || !connection.capabilities?.has(MOVE_ITEMS) || hostContext.relay.entries.has(nodeId))
      throw new ConnectError("Moves need an update on both computers", Code.Unimplemented);
    yield await hostContext.moves.serve(nodeId, method, request);

    return;
  }

  // Mirror cursors and ACKs belong to this home's journal, even after a move.
  // Redirecting them strands the old mirror: its final ACK and every resumed
  // subscription containing that cursor would fail before emitting removal.
  if (method.parent.typeName !== link.ThreadMirrorService.typeName) hostContext.redirects.refuse(method, request);

  const feature = method.name === "CallAgentBus" ? AGENT_BUS : (botFeature(method, request) ?? REMOTE_THREADS);

  if (!supportsAction(method, feature, connection, hostContext.hello().capabilities))
    throw new ConnectError("Both computers need an update for this linked action", Code.Unimplemented);

  await requireLinkedAnswerAudience(hostContext.store, request);
  signal = mirrorSignal(hostContext, method, signal);

  if (method.name === "AckThreadRange" || method.name === "GetThreadRange") {
    if (!hostContext.hello().capabilities.includes(THREAD_RANGES) || !connection.capabilities?.has(THREAD_RANGES))
      throw new ConnectError("Thread ranges require support on both computers", Code.Unimplemented);

    if (method.name === "AckThreadRange")
      yield hostContext.rangePublisher.acknowledge(nodeId, linkedMessage(link.ThreadRangeAckSchema, request));
    else {
      const input = linkedMessage(link.ThreadRangeRequestSchema, request);

      if (!input.cursor) throw new ConnectError("Missing thread range cursor", Code.InvalidArgument);
      yield await readThreadRange(hostContext.store, input.cursor, input.throughSeq);
    }

    return;
  }

  if (method.name === "WatchThreadMirror") {
    if (!hostContext.hello().capabilities.includes(THREAD_MIRROR) || !connection.capabilities?.has(THREAD_MIRROR))
      throw new ConnectError("Thread mirrors need an update on both computers", Code.Unimplemented);
    const input = linkedMessage(link.MirrorRequestSchema, request);

    const withInstances = (stream: AsyncIterable<link.MirrorUpdate>) =>
      publishMirrorInstances(hostContext, nodeId, stream);

    if (input.ranges) {
      if (!hostContext.hello().capabilities.includes(THREAD_RANGES) || !connection.capabilities.has(THREAD_RANGES))
        throw new ConnectError("Thread ranges require support on both computers", Code.Unimplemented);
      yield* withInstances(hostContext.rangePublisher.publish(nodeId, input, signal, hostContext.options.serve));

      return;
    }

    input.incremental &&=
      hostContext.hello().capabilities.includes(THREAD_MIRROR_DELTA) &&
      connection.capabilities.has(THREAD_MIRROR_DELTA);
    input.heartbeat &&=
      hostContext.hello().capabilities.includes(THREAD_WATCH_LIVENESS) &&
      connection.capabilities.has(THREAD_WATCH_LIVENESS);
    console.debug("Linked thread mirror subscribed", { peer: nodeId, side: "home" });

    try {
      yield* withInstances(
        hostContext.mirror.publish(input, hostContext.options.serve, signal, watchTiming(hostContext).heartbeatMs),
      );
    } catch (error) {
      if (!signal.aborted)
        console.warn("Linked thread mirror failed", {
          peer: nodeId,
          side: "home",
          code: ConnectError.from(error).code,
        });
      throw error;
    } finally {
      console.debug("Linked thread mirror ended", { peer: nodeId, side: "home" });
    }
  } else if (method.name === "WatchBotMirror")
    yield* hostContext.botMirror.publish(
      linkedMessage(link.MirrorRequestSchema, request),
      hostContext.options.serve,
      signal,
    );
  else if (
    method.name === "WatchThread" &&
    linkedMessage(ui.WatchThreadRequestSchema, request).watchLiveness &&
    hostContext.hello().capabilities.includes(THREAD_WATCH_LIVENESS) &&
    connection.capabilities?.has(THREAD_WATCH_LIVENESS)
  )
    yield* publishThreadWatch(
      hostContext,
      hostContext.options.serve,
      linkedMessage(ui.WatchThreadRequestSchema, request),
      signal,
      nodeId,
      linkedMessage(ui.WatchThreadRequestSchema, request).watchCoalesce &&
        hostContext.hello().capabilities.includes(THREAD_WATCH_COALESCE) &&
        Boolean(connection.capabilities?.has(THREAD_WATCH_COALESCE)),
    );
  else yield* hostContext.options.serve(method, request, signal, nodeId);
}

function serveConfiguration(
  host: LinkedComputers,
  peer: string,
  connection: Connection,
  method: DescMethod,
  request: Message,
  signal: AbortSignal,
) {
  if (method.name === "WatchConfig")
    return serveConfig(host, peer, connection, linkedMessage(link.ConfigCursorSchema, request), signal);

  if (method.name === "GetConfigBlob")
    return serveConfigBlob(host, peer, connection, linkedMessage(link.ConfigBlobRequestSchema, request), signal);
  throw new ConnectError("Unknown configuration operation", Code.Unimplemented);
}

function mirrorSignal(hostContext: LinkedComputers, method: DescMethod, signal: AbortSignal) {
  const mirrorModule =
    method.parent.typeName === link.ThreadMirrorService.typeName
      ? "threads"
      : method.name === "WatchBotMirror"
        ? "bots"
        : undefined;

  if (mirrorModule) {
    const moduleSignal = hostContext.mirrorModules[mirrorModule].signal;

    if (moduleSignal.aborted) throw new ConnectError(moduleDisabledMessage(mirrorModule), Code.FailedPrecondition);

    return AbortSignal.any([signal, moduleSignal]);
  }

  return signal;
}

const DIAGNOSTICS_METHODS = new Set([
  "ControlHomeDiagnosticsTrace",
  "ExportHomeDiagnosticsTrace",
  "CollectHomeDiagnosticsLogs",
  "ResetDiagnosticsCounters",
  "ReadDiagnosticsSnapshot",
]);

/** This computer's diagnostics for a direct partner, served by the gateway's diagnostics service. */
async function* serveDiagnostics(
  host: LinkedComputers,
  node: string,
  connection: Connection,
  method: DescMethod,
  request: Message,
  signal: AbortSignal,
): AsyncGenerator<Message> {
  const diagnostics = host.options.gateway?.diagnostics;

  // Without a gateway this computer offers no diagnostics capability.
  if (!diagnostics) throw new ConnectError("Update to see diagnostics", Code.Unimplemented);

  if (method.name === "CollectHomeDiagnosticsLogs")
    yield* diagnostics.serveLogs(host, node, connection, request, signal);
  else if (method.name === "ResetDiagnosticsCounters") yield await diagnostics.reset(host, node, connection, request);
  else if (method.name === "ReadDiagnosticsSnapshot")
    yield await readHomeDiagnostics(host, diagnostics, node, connection, request);
  else
    yield await diagnostics.serveTrace(host, node, connection, request, method.name === "ExportHomeDiagnosticsTrace");
}

async function readHomeDiagnostics(
  host: LinkedComputers,
  diagnostics: ComputerDiagnostics,
  node: string,
  connection: Connection,
  request: Message,
) {
  if (!host.hello().capabilities.includes("diagnostics_v1") || !connection.capabilities?.has("diagnostics_v1"))
    throw new ConnectError("Update to see diagnostics", Code.Unimplemented);
  const origin = host.relay.entries.get(node);

  if (origin) {
    const grant = await host.store.query(
      "SELECT 1 FROM diagnostics_grants WHERE owner_user_id=$1 AND origin_computer_id=$2 AND via_node_id=$3",
      [host.store.owner, node, origin.via_node_id],
    );

    if (!grant.length) throw new ConnectError("Diagnostics are not shared with this computer", Code.PermissionDenied);
  }

  const input = linkedMessage(ui.ComputerDiagnosticsRequestSchema, request);

  if (input.computerId)
    throw new ConnectError("Diagnostics reads are local to the receiving home", Code.PermissionDenied);

  return diagnostics.read(input);
}
