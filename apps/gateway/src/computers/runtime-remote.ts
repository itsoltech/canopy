import { type DescMethod, type Message } from "@bufbuild/protobuf";

import { Code, ConnectError } from "@connectrpc/connect";

import { computerLink as link, ui } from "@canopy/contracts";
import { pairingRequiredReason } from "@canopy/domain/computer-presence";
import { ACP_THREADS_CAPABILITY } from "@canopy/domain/release/protocol";

import {
  AGENT_BUS,
  CONFIG_SYNC,
  NODE_REF_LENGTH,
  RELAY,
  REMOTE_CLI_UPGRADE_ONLY,
  REMOTE_THREADS,
  THREAD_MIRROR,
} from "@canopy/domain/computers";

import { keyedCliInstall, supportsCliInstall } from "./cli-access.ts";
import { ACP_REGISTRY_METHODS, botFeature, linkedMessage } from "./remote-policy.ts";

import { RELAY_METHODS, relayCallback } from "./relay.ts";
import { fileHighlightDraft } from "./remote-policy.ts";

import { type PeerRow } from "./store.ts";

import { type RouteRow } from "./routes.ts";

import { computersBroadcast, computersReconnect, computersTick } from "./runtime-connection.ts";
import { computersState, ms, peerMessage, STATE_TEXT, type Connection } from "./runtime-context.ts";
import { computersEmit } from "./runtime-mirrors.ts";
import type { LinkedComputers } from "./runtime.ts";
import { alternativeConfigPath, configAllowed, stopConfig } from "./runtime-config.ts";
import {
  automationGrantFeature,
  LINKED_BOT_AUTOMATION,
  LINKED_DESKTOP_MCP,
  supportsAutomationGrant,
  USAGE_STATS,
} from "./capabilities.ts";

export async function computersStatus(hostContext: LinkedComputers, nodeId: string, status: string, updateNodeId = "") {
  await hostContext.store.status(
    nodeId,
    status,
    updateNodeId,
    new Date(hostContext.options.presenceNow?.() ?? Date.now()),
  );
  computersEmit(hostContext, nodeId);
}

export function computersChannel(hostContext: LinkedComputers, nodeId: string, feature = REMOTE_THREADS) {
  for (const c of hostContext[computersState].active.get(nodeId) ?? [])
    if (c.ready && c.protocol && c.capabilities?.has(feature) && c.remote && !c.remote.closed) return c.remote;

  return undefined;
}

function configuredConnections(host: LinkedComputers, nodeId: string) {
  return [...(host[computersState].active.get(nodeId) ?? [])].filter((c) => configAllowed(host, nodeId, c));
}

function automationConnection(host: LinkedComputers, configured: readonly Connection[], feature: string) {
  if (!supportsAutomationGrant(feature, new Set(host.hello().capabilities))) return;

  return configured.find(
    (c) =>
      c.configAccess &&
      !c.configAccess.signal.aborted &&
      c.capabilities?.has(REMOTE_THREADS) &&
      supportsAutomationGrant(feature, c.capabilities),
  );
}

export function computersRelayChannel(hostContext: LinkedComputers, nodeId: string) {
  if (!hostContext.hello().capabilities.includes(RELAY)) return undefined;

  for (const c of hostContext[computersState].active.get(nodeId) ?? [])
    if (c.ready && c.protocol && c.relayReady && c.capabilities?.has(RELAY) && c.remote && !c.remote.closed)
      return c.remote;

  return undefined;
}

export async function computersComputerMessage(hostContext: LinkedComputers, peer: PeerRow, routes: RouteRow[] = []) {
  const result = peerMessage(peer, hostContext.capabilities(peer.node_id), routes);

  if (peer.status === "pairing_required" && !peer.via_node_id)
    result.unavailableReason = pairingRequiredReason(peer.display_name || peer.name);
  result.shareOnwardNodeIds = hostContext.relay.selected(peer.node_id);
  result.shareConfig = peer.share_config;
  result.peerShareConfig = peer.peer_share_config;
  result.configClockAheadMinutes = hostContext.config?.ahead.get(peer.node_id) ?? 0;

  if (!peer.via_node_id) result.configAlternativeName = await alternativeConfigPath(hostContext, peer.node_id);
  computersConnectionState(hostContext, result);
  // The same negotiation as the link: each side's advertised features. This computer is named first when both lack it.
  result.configUpdateNodeId = !hostContext.hello().capabilities.includes(CONFIG_SYNC)
    ? hostContext.hello().nodeId
    : !peer.capabilities.includes(CONFIG_SYNC)
      ? peer.node_id
      : "";
  result.configSyncStatus = result.configUpdateNodeId
    ? "needs_update"
    : !peer.share_config || !peer.peer_share_config
      ? "off"
      : !configAllowed(hostContext, peer.node_id)
        ? "unreachable"
        : hostContext.config?.syncing.get(peer.node_id) !== false
          ? "syncing"
          : "up_to_date";

  if (peer.via_node_id) {
    const via = await hostContext.store.peer(peer.via_node_id);
    result.viaNodeId = peer.via_node_id;
    result.viaName = via?.display_name || via?.name || "the relay";
    result.relayOrigin = peer.relay_role === "origin";
    result.diagnosticsGrantEligible = peer.relay_role === "origin" || peer.relay_role === "both";

    if (!computersRelayChannel(hostContext, peer.via_node_id)) {
      result.status = via?.status === "connected" ? "unreachable" : via?.status || "unreachable";
      result.statusSinceMs = via ? ms(via.status_since) : result.statusSinceMs;

      if (via?.status === "pairing_required") result.unavailableReason = pairingRequiredReason(result.viaName);
      else
        result.unavailableReason =
          via?.status === "connected"
            ? `Available through ${result.viaName}, which is reconnecting.`
            : `Available through ${result.viaName}, which ${STATE_TEXT.get(result.status) ?? "is unreachable"} since ${await computersTime(hostContext, new Date(Number(result.statusSinceMs)))}`;
    }
  }

  return result;
}

/** Which side dialled the live link, and the route an outgoing link runs over. */
function computersConnectionState(hostContext: LinkedComputers, result: ui.LinkedComputer) {
  const ready = [...(hostContext[computersState].active.get(result.nodeId) ?? [])].filter((c) => c.ready);
  const outgoing = new Set(ready.flatMap((c) => (c.route ? [c.route] : [])));
  const incoming = ready.some((c) => !c.route);
  result.connectionDirection =
    outgoing.size && incoming ? "both" : outgoing.size ? "outgoing" : incoming ? "incoming" : "";

  for (const route of result.routes) route.inUse = outgoing.has(route.address);
}

export async function computersTime(hostContext: LinkedComputers, since: Date) {
  // Use UTC when the local time zone is unavailable.
  const zone = (await hostContext.options.zone?.().catch(() => undefined)) || "UTC";

  const today =
    new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(since) ===
    new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date());

  return new Intl.DateTimeFormat("en", {
    timeZone: zone,
    hour: "numeric",
    minute: "2-digit",
    ...(!today && { day: "numeric", month: "short" }),
  }).format(since);
}

export interface ComputersRemoteMethods {
  capabilities(nodeId: string): string[];
  supportsDesktopMcp(nodeId: string): boolean;
  reachable(): string[];
  canCall(nodeId: string): boolean;
  computer(nodeId: string): Promise<ui.LinkedComputer | undefined>;
  resolve(ref: string): Promise<Pick<PeerRow, "node_id">>;
  remote(nodeId: string, method: DescMethod, request: Message, signal: AbortSignal): AsyncGenerator<Message>;
  unavailable(nodeId: string): Promise<ConnectError>;
  announce(state: string): Promise<void>;
  close(state?: string): Promise<void>;
}

export const computersRemoteMethods: ComputersRemoteMethods = {
  /** Live features, or the last handshake persisted for offline mirror reads. */
  capabilities(this: LinkedComputers, nodeId: string): string[] {
    const indirect = this.relay.entries.get(nodeId);

    if (indirect) return indirect.capabilities;
    const all = new Set<string>();

    for (const c of this[computersState].active.get(nodeId) ?? [])
      if (c.ready && c.protocol) for (const name of c.capabilities ?? []) all.add(name);

    return all.size ? [...all] : (this[computersState].capabilities.get(nodeId) ?? []);
  },

  /** Choose the transport before sending. Dispatch checks the live connection again. */
  supportsDesktopMcp(this: LinkedComputers, nodeId: string) {
    if (this.relay.entries.has(nodeId)) return false;

    return Boolean(automationConnection(this, configuredConnections(this, nodeId), LINKED_DESKTOP_MCP));
  },

  /** Peers whose threads this computer can show and act on right now. */
  reachable(this: LinkedComputers): string[] {
    return [...this[computersState].active.keys(), ...this.relay.entries.keys()].filter(
      (id) => this.canCall(id) && this.relay.entries.get(id)?.relay_role !== "origin",
    );
  },

  /** Includes callback-only origins for the agent bus's existing call references. */
  canCall(this: LinkedComputers, nodeId: string): boolean {
    const p = this.relay.entries.get(nodeId);

    if (!p) return Boolean(computersChannel(this, nodeId));

    return p.status === "connected" && Boolean(p.via_node_id && computersRelayChannel(this, p.via_node_id));
  },

  async computer(this: LinkedComputers, nodeId: string) {
    const peer = await this.store.computer(nodeId);

    return peer && computersComputerMessage(this, peer, [...(await this[computersState].routes.list(nodeId))]);
  },

  /** The linked computer of a qualified id's suffix. */
  async resolve(this: LinkedComputers, ref: string) {
    const peers = ref.length === NODE_REF_LENGTH ? await this.store.matchingHomes(ref) : [];

    if (peers.length !== 1) throw new ConnectError("That computer is no longer linked", Code.NotFound);

    return peers[0]!;
  },

  /** One call on a peer's home threads. Fails at once when it cannot be delivered; nothing waits for a reconnect. */
  async *remote(
    this: LinkedComputers,
    nodeId: string,
    method: DescMethod,
    request: Message,
    signal: AbortSignal,
  ): AsyncGenerator<Message> {
    if (this.reads.blocked(nodeId)) throw await this.unavailable(nodeId);
    const keyed = keyedCliInstall(method, request);
    const guardedCli = method.name === "InstallCli" && linkedMessage(ui.InstallCliRequestSchema, request).upgradeOnly;

    const grantFeature = automationGrantFeature(request);

    const indirect = this.relay.entries.get(nodeId);

    if (indirect) {
      if (
        grantFeature ||
        guardedCli ||
        keyed ||
        fileHighlightDraft(method, request) ||
        !RELAY_METHODS.has(method.name) ||
        (indirect.relay_role === "origin" && !relayCallback(method, request))
      )
        throw new ConnectError("This relay entry is read only", Code.PermissionDenied);
      const remote = indirect.via_node_id && computersRelayChannel(this, indirect.via_node_id);

      if (!remote || !this.canCall(nodeId)) throw await this.unavailable(nodeId);

      let feature =
        botFeature(method, request) ?? (method.name === "WatchThreadMirror" ? THREAD_MIRROR : REMOTE_THREADS);

      if (method.name === "ReadDiagnosticsSnapshot") feature = "diagnostics_v1";

      if (method.name === "CollectHomeDiagnosticsLogs") feature = "diagnostics_logs_v1";

      if (method.name === "CallAgentBus") feature = AGENT_BUS;

      if (!this.hello().capabilities.includes(feature) || !indirect.capabilities.includes(feature))
        throw new ConnectError("The linked computer needs an update for this action", Code.FailedPrecondition);
      yield* this.relay.guard(
        () =>
          this.relay.entries.get(nodeId)?.via_node_id === indirect.via_node_id &&
          this.relay.entries.get(nodeId)?.relay_role === indirect.relay_role &&
          this.canCall(nodeId),
        signal,
        (s) => remote.call(method, request, s, { targetNodeId: nodeId, originNodeId: "", relayHops: 0 }),
      );

      return;
    }

    const registry = ACP_REGISTRY_METHODS.has(method.name);

    if (method.parent.typeName === link.ConfigSyncService.typeName || registry || keyed || grantFeature) {
      const configured = configuredConnections(this, nodeId);

      if (!configured.length) throw new ConnectError("Configuration sharing is off", Code.FailedPrecondition);

      // Pin the grant check to the connection carrying this operation. An older peer would ignore the field.
      const connection = grantFeature
        ? automationConnection(this, configured, grantFeature)
        : keyed
          ? configured.find((c) => supportsCliInstall(this, c, guardedCli))
          : registry
            ? configured.find((c) => c.capabilities?.has(ACP_THREADS_CAPABILITY))
            : configured[0];

      const grant = connection?.configAccess?.signal;

      if (grantFeature && !grant)
        throw new ConnectError(
          grantFeature === LINKED_BOT_AUTOMATION
            ? "Update both computers to use Browser or Device in bot chat."
            : "Update both computers to use Agent Desktop in bot chat.",
          Code.FailedPrecondition,
        );

      if (!connection?.remote || !grant)
        throw new ConnectError(
          keyed ? "Update both computers to manage this CLI." : "Update the linked computer to use the ACP registry.",
          Code.FailedPrecondition,
        );
      const admitted = AbortSignal.any([signal, grant]);

      for await (const response of connection.remote.call(method, request, admitted)) {
        admitted.throwIfAborted();
        yield response;
      }

      admitted.throwIfAborted();

      return;
    }

    const remote = guardedCli
      ? this.hello().capabilities.includes(REMOTE_CLI_UPGRADE_ONLY) &&
        computersChannel(this, nodeId, REMOTE_CLI_UPGRADE_ONLY)
      : computersChannel(this, nodeId, method.name === "GetUsageBuckets" ? USAGE_STATS : REMOTE_THREADS);

    if (!remote && guardedCli && computersChannel(this, nodeId))
      throw new ConnectError("Update Canopy on this computer, then retry Update all.", Code.FailedPrecondition);

    if (!remote) throw await this.unavailable(nodeId);

    let feature = botFeature(method, request);

    if (method.name === "GetUsageBuckets") feature = USAGE_STATS;

    if (method.name === "ResetDiagnosticsCounters") feature = "diagnostics_v1";

    if (["ControlHomeDiagnosticsTrace", "ExportHomeDiagnosticsTrace"].includes(method.name))
      feature = "diagnostics_trace_v1";

    if (method.name === "CollectHomeDiagnosticsLogs") feature = "diagnostics_logs_v1";

    if (method.name === "CallAgentBus") feature = AGENT_BUS;

    if (feature && (!this.hello().capabilities.includes(feature) || !this.capabilities(nodeId).includes(feature))) {
      const peer = await this.store.peer(nodeId);
      throw new ConnectError(
        `${peer?.display_name || peer?.name || "The other computer"} needs an update for this action`,
        Code.FailedPrecondition,
      );
    }

    yield* remote.call(method, request, signal);
  },

  /** Why a peer's threads cannot be reached, in the words the UI shows. */
  async unavailable(this: LinkedComputers, nodeId: string): Promise<ConnectError> {
    const peer = await this.store.computer(nodeId);

    if (!peer) return new ConnectError("That computer is no longer linked", Code.NotFound);

    if (peer.via_node_id && !computersRelayChannel(this, peer.via_node_id)) {
      const computer = await computersComputerMessage(this, peer);

      return new ConnectError(
        computer.unavailableReason,
        ["updating", "restarting", "sleeping", "shutting_down"].includes(computer.status)
          ? Code.FailedPrecondition
          : Code.Unavailable,
        { "canopy-error-scope": "computer" },
      );
    }

    const name = peer.display_name || peer.name;

    if (peer.status === "needs_update")
      return new ConnectError(
        peer.update_node_id === this[computersState].identity.node_id
          ? `This computer needs an update to work with ${name}`
          : `${name} needs an update`,
        Code.FailedPrecondition,
      );

    if (peer.status === "connected") {
      return this.capabilities(nodeId).length && !this.capabilities(nodeId).includes(REMOTE_THREADS)
        ? new ConnectError(`${name} needs an update to share its threads`, Code.FailedPrecondition)
        : new ConnectError(`${name} is reconnecting. Try again in a moment.`, Code.Unavailable);
    }

    if (peer.status === "pairing_required")
      return new ConnectError(pairingRequiredReason(name), Code.FailedPrecondition);
    const time = await computersTime(this, new Date(peer.status_since));

    return new ConnectError(
      `${name} ${STATE_TEXT.get(peer.status) ?? "is unreachable"} since ${time}`,
      ["updating", "restarting", "sleeping", "shutting_down"].includes(peer.status)
        ? Code.FailedPrecondition
        : Code.Unavailable,
      { "canopy-error-scope": "computer" },
    );
  },

  async announce(this: LinkedComputers, state: string) {
    if (!["updating", "restarting", "sleeping", "shutting_down", "connected"].includes(state))
      throw new ConnectError("Unknown presence state", Code.InvalidArgument);
    const waking = state === "connected" && this[computersState].paused;
    this[computersState].announced = state;

    if (state === "sleeping") this[computersState].paused = true;
    const departure = await this.options.gateway?.departures.snapshot();
    computersBroadcast(this, {
      body: { case: "presence", value: { state, announcedAtMs: BigInt(Date.now()), departure } },
    });
    // Allow queued control frames to reach the socket before a lifecycle stop.
    await new Promise((resolve) => setTimeout(resolve, 100));

    if (state === "connected") {
      this[computersState].paused = false;

      if (waking) computersReconnect(this);
      await computersTick(this);
    }
  },

  async close(this: LinkedComputers, state = "shutting_down") {
    if (this[computersState].stopped) return;
    this[computersState].stopped = true;
    const reads = this.reads.close();
    const usage = this.usage.close();
    // No move starts settling while the presence goes out: a stopping computer only finishes what runs.
    const moves = this.moves?.close();
    const announced = this[computersState].announced;
    await this.announce(state === "shutting_down" && announced !== "connected" ? announced : state);
    clearInterval(this[computersState].timer);
    this.relay.close();
    await this[computersState].lan?.close();
    this[computersState].lan = undefined;

    for (const controller of this[computersState].dialing.values()) controller.abort();

    for (const controller of this[computersState].mirroring.values()) controller.abort();

    for (const controller of this[computersState].botMirroring.values()) controller.abort();

    for (const node of this[computersState].active.keys()) stopConfig(this, node);

    for (const set of this[computersState].active.values()) for (const c of set) c.close();
    this[computersState].unsubscribe?.();
    this[computersState].workerRecords?.();
    this.options.network.mount("link", undefined);
    await moves;
    await reads;
    await usage;
    await Promise.allSettled(this[computersState].tasks);
  },
};
