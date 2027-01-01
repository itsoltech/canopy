import { backgroundFailure } from "../background-failure.ts";
import { detachDatabaseScope } from "../database-runner.ts";
import type { MessageInitShape } from "@bufbuild/protobuf";

import { Code, ConnectError } from "@connectrpc/connect";

import { computerLink as link } from "@canopy/contracts";

import { LinkOutput } from "./link-output.ts";
import { DEPARTURE_WINDOW_MS, RESTART_PRESENCE } from "@canopy/domain/computer-presence";

import { type PeerRow } from "./store.ts";

import { computersState, LAST_SEEN_WRITE_MS, type Connection } from "./runtime-context.ts";
import { computersReceive } from "./runtime-frames.ts";
import { computersAdvertise } from "./runtime-lan.ts";
import { computersEmit, computersSyncMirror } from "./runtime-mirrors.ts";
import { computersStatus } from "./runtime-remote.ts";
import type { LinkedComputers } from "./runtime.ts";
import { CertificatePinMismatch, discoverCertificate, linkClient } from "./transport.ts";
import { refreshConfigGroup, stopConfig, syncConfig } from "./runtime-config.ts";
import { PEER_HANDSHAKE_TIMEOUT_MS, PEER_HEARTBEAT_MS } from "./timing.ts";
import { linkFailure } from "./link-session.ts";
import { wireHello } from "./hello.ts";

export function computersBroadcast(hostContext: LinkedComputers, frame: MessageInitShape<typeof link.LinkFrameSchema>) {
  for (const set of hostContext[computersState].active.values())
    for (const c of set)
      c.send(
        frame.body?.case === "presence" &&
          frame.body.value.state === "restarting" &&
          !c.capabilities?.has(RESTART_PRESENCE)
          ? { body: { case: "presence", value: { ...frame.body.value, state: "updating" } } }
          : frame,
      );
}

/** Stop previews before allowing the control channel to flush the unlink notification. */
export async function computersRevokePeer(hostContext: LinkedComputers, nodeId: string) {
  for (const connection of hostContext[computersState].active.get(nodeId) ?? []) {
    connection.remote?.close();
    connection.send({ body: { case: "unlinked", value: {} } });
  }

  await new Promise((resolve) => setTimeout(resolve, 100));

  for (const connection of hostContext[computersState].active.get(nodeId) ?? []) connection.close();
  hostContext[computersState].dialing.get(nodeId)?.abort();
}

/** Dial unlinked partners on the next tick: drop backed-off retries and open read circuits. A dial controller
 * also owns its live link, so links and attempts in flight are left alone. */
export function computersRedial(hostContext: LinkedComputers) {
  hostContext[computersState].retry.clear();

  for (const node of hostContext[computersState].capabilities.keys()) hostContext.reads.connected(node);
}

/** Wake and network changes retire the old sockets; the next dial still verifies the saved pin. */
export function computersReconnect(hostContext: LinkedComputers, flushMs = 0) {
  computersRedial(hostContext);

  for (const controller of hostContext[computersState].dialing.values()) controller.abort();

  const connections = [...hostContext[computersState].active.values()].flatMap((set) => [...set]);

  for (const connection of connections) connection.retiring = true;

  const retire = () => {
    for (const connection of connections) connection.close();
  };

  if (flushMs && connections.length) setTimeout(retire, flushMs).unref();
  else retire();
}

export function computersTrack(hostContext: LinkedComputers, nodeId: string, connection: Connection) {
  const set = hostContext[computersState].active.get(nodeId) ?? new Set();
  set.add(connection);
  hostContext[computersState].active.set(nodeId, set);

  return async () => {
    connection.configAccess?.abort();
    connection.remote?.close();
    set.delete(connection);

    if (!set.size) stopConfig(hostContext, nodeId);

    if (!set.size) {
      hostContext[computersState].active.delete(nodeId);

      if (!connection.retiring) hostContext.reads.disconnected(nodeId);

      if (hostContext[computersState].stopped) return;
      const peer = await hostContext.store.peer(nodeId);

      if (peer && ["connected", "needs_update"].includes(peer.status))
        await computersStatus(hostContext, nodeId, "unreachable", peer.update_node_id);
      else computersEmit(hostContext, nodeId);
    } else computersEmit(hostContext, nodeId);
    hostContext.relay.check();
    await hostContext.relay.refresh();
  };
}

/** Only liveness belongs on the ordered frame reader. A busy writer must not delay replies or cancellations. */
export function computersHeartbeat(hostContext: LinkedComputers, nodeId: string, connection: Connection) {
  connection.seen = Date.now();
  const state = hostContext[computersState];

  if (
    state.stopped ||
    connection.lastSeenWritePending ||
    connection.seen - (connection.lastSeenWriteAt ?? 0) < LAST_SEEN_WRITE_MS
  )
    return;
  connection.lastSeenWriteAt = connection.seen;
  connection.lastSeenWritePending = true;
  const received = new Date(connection.seen);
  const active = () => !state.stopped && !connection.retiring && state.active.get(nodeId)?.has(connection);

  const task = detachDatabaseScope(async () => {
    try {
      // Another link may have already stored a newer timestamp while this one waited for the writer.
      const known = await hostContext.store.dialectQuery(
        (d) => {
          const at = d.sqlite ? "$3" : "$3::timestamptz";

          return `UPDATE computer_peers SET last_seen=CASE WHEN last_seen>${at} THEN last_seen ELSE ${at} END
            WHERE owner_user_id=$1 AND node_id=$2 AND via_node_id IS NULL RETURNING node_id`;
        },
        [hostContext.store.owner, nodeId, received],
      );

      if (!known.length && active()) connection.send({ body: { case: "unlinked", value: {} } });
    } catch {
      if (active()) connection.close(new ConnectError("Computer link heartbeat failed", Code.Internal));
    } finally {
      connection.lastSeenWritePending = false;
    }
  });

  state.tasks.add(task);
  void task.finally(() => state.tasks.delete(task));
}

/**
 * Heartbeats and dead links, on every interval and without the database: a slow tick must not silence a live
 * link. A late interval means this process stalled, and the peer's frames may still wait unread: no verdict then.
 */
export function computersPulse(hostContext: LinkedComputers) {
  const heartbeat = hostContext.options.heartbeatMs ?? PEER_HEARTBEAT_MS;
  const now = Date.now();
  const stalled = hostContext[computersState].pulsed > 0 && now - hostContext[computersState].pulsed > heartbeat * 2;
  hostContext[computersState].pulsed = now;

  if (hostContext[computersState].stopped || hostContext[computersState].paused) return;

  for (const [nodeId, set] of hostContext[computersState].active)
    for (const c of set) {
      if (!stalled && now - c.seen > heartbeat * 4)
        c.close(new ConnectError("Computer link heartbeat timed out", Code.DeadlineExceeded));
      else if (c.ready) {
        c.send({
          body: {
            case: "heartbeat",
            value: {
              sentAtMs: BigInt(now),
              echoSequence: c.echo?.send(performance.now(), heartbeat * 2) ?? 0n,
            },
          },
        });

        if (c.echo && now - (c.echoReportedAt ?? 0) >= 30_000) {
          hostContext.options.gateway?.diagnostics.link(nodeId, "computer")?.report(c.echo.batch(), c);
          c.echoReportedAt = now;
        }
      }
    }
}

export async function computersTick(hostContext: LinkedComputers) {
  if (
    hostContext[computersState].tickRunning ||
    hostContext[computersState].stopped ||
    hostContext[computersState].paused
  )
    return;
  hostContext[computersState].tickRunning = true;

  try {
    computersAdvertise(hostContext);
    await refreshConfigGroup(hostContext);

    for (const peer of await hostContext.store.peers()) {
      if (hostContext[computersState].stopped || hostContext[computersState].paused) break;
      const now = hostContext.options.presenceNow?.() ?? Date.now();

      if (
        ["updating", "restarting"].includes(peer.status) &&
        now - new Date(peer.status_since).getTime() >= DEPARTURE_WINDOW_MS &&
        !hostContext.canCall(peer.node_id)
      )
        await computersStatus(hostContext, peer.node_id, "unreachable");
      computersSyncMirror(hostContext, peer.node_id);
      syncConfig(hostContext, peer.node_id);
      hostContext.usage.tick(peer.node_id);
      const active = hostContext[computersState].active.get(peer.node_id);

      if (active?.size) continue;

      if (
        hostContext.reads.blocked(peer.node_id) ||
        hostContext[computersState].dialing.has(peer.node_id) ||
        (hostContext[computersState].retry.get(peer.node_id)?.at ?? 0) > Date.now()
      )
        continue;
      const controller = new AbortController();
      hostContext[computersState].dialing.set(peer.node_id, controller);

      const task = computersDial(hostContext, peer, controller)
        .catch(() => {
          // Database failures must not escape the background reconnect loop.
          console.warn("Computer link reconnect failed; retrying on the next heartbeat");
        })
        .finally(() => {
          hostContext[computersState].dialing.delete(peer.node_id);
          hostContext[computersState].tasks.delete(task);
        });

      hostContext[computersState].tasks.add(task);
    }

    for (const p of hostContext.relay.entries.values()) computersSyncMirror(hostContext, p.node_id);
    await hostContext.relay.refresh();
    void hostContext.moves?.tick().catch(backgroundFailure("Computer move recovery failed"));
  } finally {
    hostContext[computersState].tickRunning = false;
  }
}

export async function computersDial(hostContext: LinkedComputers, peer: PeerRow, controller: AbortController) {
  let retired = false;
  let verifiedPin = false;
  const mismatches = new Map<string, string>();

  for (const route of await hostContext[computersState].routes.list(peer.node_id)) {
    const { address } = route;

    if (
      controller.signal.aborted ||
      hostContext[computersState].stopped ||
      hostContext[computersState].paused ||
      hostContext[computersState].active.get(peer.node_id)?.size
    )
      return;

    const output = new LinkOutput({
      maxItems: 256,
      reservedItems: 240,
      overflow: () => {
        console.warn("Computer link output overflow", { side: "dialer", limit: 256 });

        return new ConnectError("Computer link fell behind", Code.ResourceExhausted);
      },
    });

    const routeController = new AbortController();
    const client = linkClient(address, peer.certificate, hostContext[computersState].identity);

    const connection: Connection = {
      write: (frame, signal, grant) => output.writeFrame(frame, signal, grant),
      send: (f, grant) => {
        if (!output.closed && !output.pushFrame(f, grant))
          connection.close(new ConnectError("Computer link fell behind", Code.ResourceExhausted));
      },
      close: (reason) => {
        if (reason) console.warn("Computer link closing", { side: "dialer", ...linkFailure(reason) });
        connection.configAccess?.abort();
        output.close(reason);
        routeController.abort(reason);
        connection.remote?.close();
        client.close(reason);
      },
      seen: Date.now(),
      ready: false,
      route: address,
    };

    const release = computersTrack(hostContext, peer.node_id, connection);
    let greeted = false;

    try {
      const hello = wireHello(hostContext.hello());
      connection.announced = hello.addresses.join();
      connection.send({ body: { case: "hello", value: hello } });
      // Queued hello is sent only after verification. No heartbeat may precede it.
      const started = performance.now();
      await discoverCertificate(address, peer.fingerprint, hostContext[computersState].identity);
      verifiedPin = true;
      hostContext[computersState].identityChecks.delete(peer.node_id);
      const latency = performance.now() - started;

      const deadline = setTimeout(() => {
        if (!greeted) connection.close(new ConnectError("Computer link handshake timed out", Code.DeadlineExceeded));
      }, PEER_HANDSHAKE_TIMEOUT_MS);

      try {
        for await (const frame of client.connect(output.frames(), {
          signal: AbortSignal.any([controller.signal, routeController.signal]),
        })) {
          if (!greeted && !["welcome", "unlinked"].includes(frame.body.case ?? ""))
            throw new ConnectError("Handshake required", Code.FailedPrecondition);

          if (!greeted && frame.body.case === "welcome") {
            if (hostContext[computersState].announced !== "connected")
              connection.send({
                body: {
                  case: "presence",
                  value: {
                    state:
                      hostContext[computersState].announced === "restarting"
                        ? "updating"
                        : hostContext[computersState].announced,
                    announcedAtMs: BigInt(Date.now()),
                    departure: await hostContext.options.gateway?.departures.snapshot(),
                  },
                },
              });
          }

          greeted = true;
          clearTimeout(deadline);
          await computersReceive(hostContext, peer.node_id, frame, connection);

          if (frame.body.case === "welcome")
            await hostContext[computersState].routes.success(peer.node_id, address, latency);

          if (controller.signal.aborted) break;
        }
      } finally {
        clearTimeout(deadline);
      }

      if (greeted) {
        hostContext[computersState].retry.delete(peer.node_id);
        break;
      }
    } catch (error) {
      if (!controller.signal.aborted) console.warn("Computer link dial ended", { ...linkFailure(error), greeted });
      const mismatch = error instanceof CertificatePinMismatch;

      // RPC auth/validation failures say nothing about the server's identity. Only the local TLS probe does.
      if (mismatch && route.source === "manual") mismatches.set(address, error.fingerprint);

      if (mismatch && route.source === "lan") await hostContext[computersState].routes.remove(peer.node_id, address);
      else if (!greeted && !controller.signal.aborted)
        await hostContext[computersState].routes.failure(peer.node_id, address);
    } finally {
      retired ||= connection.retiring ?? false;
      client.close();
      output.close();
      await release();
    }
  }

  if (!controller.signal.aborted && !hostContext[computersState].stopped)
    await computersCheckIdentity(hostContext, peer, mismatches, verifiedPin);

  const delay = Math.min(30_000, (hostContext[computersState].retry.get(peer.node_id)?.delay ?? 500) * 2);

  if (!retired && !controller.signal.aborted && !hostContext.canCall(peer.node_id))
    hostContext.reads.disconnected(peer.node_id);
  hostContext[computersState].retry.set(peer.node_id, { delay, at: Date.now() + delay + (Math.random() * delay) / 4 });
}

/** Exhaust other routes first. A pinned TLS session or a live incoming link outweighs a stale manual address. */
async function computersCheckIdentity(
  hostContext: LinkedComputers,
  peer: PeerRow,
  routes: Map<string, string>,
  verifiedPin: boolean,
) {
  const state = hostContext[computersState];
  const previous = state.identityChecks.get(peer.node_id);

  if (verifiedPin || [...(state.active.get(peer.node_id) ?? [])].some((c) => c.ready) || !routes.size) {
    state.identityChecks.delete(peer.node_id);

    return;
  }

  state.identityChecks.set(peer.node_id, { expected: peer.fingerprint, routes });

  if (
    previous?.expected === peer.fingerprint &&
    [...routes].some(([address, fingerprint]) => previous.routes.get(address) === fingerprint)
  )
    await computersStatus(hostContext, peer.node_id, "pairing_required");
}
