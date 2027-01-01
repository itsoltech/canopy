import { backgroundFailure } from "../background-failure.ts";
import { create } from "@bufbuild/protobuf";
import { MirrorDiagnostics } from "../diagnostics/sync.ts";

import { Code, ConnectError, type ConnectRouter } from "@connectrpc/connect";

import { computerLink as link, type ui } from "@canopy/contracts";

import { MOVE_ITEMS, RELAY } from "@canopy/domain/computers";

import { ThreadMirror } from "./mirror.ts";
import { ThreadRangeStore } from "./range-store.ts";
import { ThreadRangePublisher } from "./range-publish.ts";

import { Redirects } from "./redirects.ts";

import { ComputerMoves } from "./moves.ts";

import { ComputerRelay } from "./relay.ts";

import { BotMirror } from "./bot-mirror.ts";

import { Routes } from "./routes.ts";

import {
  computerGuard,
  computersState,
  LinkedComputersState,
  type Connection,
  type Options,
} from "./runtime-context.ts";
import { acceptPreview } from "./preview-link.ts";
import { computersAccept } from "./runtime-frames.ts";
import {
  computersEmit,
  computersMirrorsMethods,
  computersSyncMirror,
  type ComputersMirrorsMethods,
} from "./runtime-mirrors.ts";
import { computersMovable, computersPresenceMethods, type ComputersPresenceMethods } from "./runtime-presence.ts";
import { computersRemoteMethods, type ComputersRemoteMethods } from "./runtime-remote.ts";
import { linkHandler, remoteCertificate, type LinkIdentity } from "./transport.ts";
import { requireDesktopRole } from "../role.ts";
import { fetchConfigBlob } from "./runtime-blobs.ts";
import { ConfigSync } from "../config-sync/engine.ts";
import { PeerReads } from "./reads.ts";
import { ModuleStreams } from "../module-streams.ts";
import { computersBroadcast } from "./runtime-connection.ts";
import { wireHello } from "./hello.ts";
import { UsageSync } from "./usage.ts";

export { computerGuard, type ComputerChange } from "./runtime-context.ts";

export class LinkedComputers {
  readonly reads: PeerReads;
  readonly usage = new UsageSync(this);
  declare hello: ComputersPresenceMethods["hello"];
  declare start: ComputersPresenceMethods["start"];
  declare snapshot: ComputersPresenceMethods["snapshot"];
  declare createPairing: ComputersPresenceMethods["createPairing"];
  declare pair: ComputersPresenceMethods["pair"];
  declare manage: ComputersPresenceMethods["manage"];
  declare subscribe: ComputersMirrorsMethods["subscribe"];
  declare capabilities: ComputersRemoteMethods["capabilities"];
  declare supportsDesktopMcp: ComputersRemoteMethods["supportsDesktopMcp"];
  declare reachable: ComputersRemoteMethods["reachable"];
  declare canCall: ComputersRemoteMethods["canCall"];
  declare computer: ComputersRemoteMethods["computer"];
  declare resolve: ComputersRemoteMethods["resolve"];
  declare remote: ComputersRemoteMethods["remote"];
  declare unavailable: ComputersRemoteMethods["unavailable"];
  declare announce: ComputersRemoteMethods["announce"];
  declare close: ComputersRemoteMethods["close"];

  readonly [computersState] = new LinkedComputersState();

  readonly mirrorModules = new ModuleStreams();

  setMirrorModules(settings: ui.UserSettings) {
    if (!this.mirrorModules.update(settings) || !this[computersState].ready || this[computersState].stopped) return;
    computersBroadcast(this, { body: { case: "hello", value: wireHello(this.hello()) } });

    for (const node of this.reachable()) computersSyncMirror(this, node);
  }

  diagnosticsWatches() {
    return this[computersState].mirroring.size + this[computersState].botMirroring.size;
  }

  diagnostics(node: string, metric: number, value: number) {
    this.options.gateway?.diagnostics.sync(node, metric, value);
  }

  watchDiagnostic(node: string, delta: number) {
    this.options.gateway?.diagnostics.syncWatch(node, delta);
  }

  /** Sends a frame on every ready link to a direct partner that offers `capability`. */
  sendToPeer(nodeId: string, capability: string, frame: Parameters<Connection["send"]>[0]) {
    for (const connection of this[computersState].active.get(nodeId) ?? [])
      if (connection.ready && connection.capabilities?.has(capability)) connection.send(frame);
  }

  readonly mirror: ThreadMirror;
  readonly ranges: ThreadRangeStore;
  readonly rangePublisher: ThreadRangePublisher;

  readonly botMirror: BotMirror;

  readonly config: ConfigSync | undefined;

  readonly relay: ComputerRelay;

  readonly redirects: Redirects;

  readonly moves: ComputerMoves | undefined;

  constructor(readonly options: Options) {
    requireDesktopRole(options.network.role);

    if (options.gateway) {
      requireDesktopRole(options.gateway.role);
      options.store.actions = options.gateway.actions;
    }

    this.reads = new PeerReads(options.backoffNow, options.readTiming);
    this[computersState].routes = new Routes(options.store);
    const interceptors = options.gateway ? [options.gateway.diagnostics.interceptor] : [];

    if (this.relocation) interceptors.push(this.relocation.interceptor);
    options.network.mount("link", linkHandler(this.routes, interceptors));
    this.mirror = new ThreadMirror(options.store, (node) =>
      this.options.gateway?.diagnostics.workerDiagnosticsEnabled
        ? new MirrorDiagnostics((id, value) => this.diagnostics(node, id, value))
        : undefined,
    );
    this.ranges = new ThreadRangeStore(options.store);
    this.rangePublisher = new ThreadRangePublisher(options.store);
    this.botMirror = new BotMirror(options.store);
    this.config = options.shared ? new ConfigSync(options.store, options.shared, () => this.hello().nodeId) : undefined;

    if (this.config) this.config.fetchBlob = (nodeId, hash) => fetchConfigBlob(this, nodeId, hash);
    this.relay = new ComputerRelay(options.store, {
      self: () => this[computersState].identity.node_id,
      enabled: (nodeId) => this.hello().capabilities.includes(RELAY) && this.capabilities(nodeId).includes(RELAY),
      send: (nodeId, catalog) => {
        for (const c of this[computersState].active.get(nodeId) ?? [])
          if (c.ready && c.protocol && c.capabilities?.has(RELAY))
            c.send({ body: { case: "relayCatalog", value: catalog } });
      },
      changed: (nodeId, removed) => computersEmit(this, nodeId, removed),
    });
    this.redirects = new Redirects(options.store, () => this[computersState].identity.node_id);
    this.moves =
      options.gateway && options.serve
        ? new ComputerMoves(options.store, {
            gateway: options.gateway,
            redirects: this.redirects,
            ...(options.moveHook && { hook: options.moveHook }),
            self: () => ({ nodeId: this[computersState].identity.node_id, name: this[computersState].identity.name }),
            name: async (nodeId) => {
              const p = await this.store.computer(nodeId);

              return p?.display_name || p?.name || "the other computer";
            },
            ready: (nodeId) => computersMovable(this, nodeId),
            unavailable: async (nodeId) => {
              if (!(await this.store.peer(nodeId))) return "Moves work only between directly linked computers.";

              if (!this.reachable().includes(nodeId)) return (await this.unavailable(nodeId)).rawMessage;

              return computersMovable(this, nodeId)
                ? ""
                : `${(await this.store.peer(nodeId))?.display_name || "The other computer"} needs an update to receive moves.`;
            },
            call: (nodeId, method, request, signal) => this.remote(nodeId, method, request, signal),
            broadcast: (items) => {
              for (const set of this[computersState].active.values())
                for (const c of set)
                  if (c.ready && c.protocol && c.capabilities?.has(MOVE_ITEMS))
                    c.send({ body: { case: "moved", value: { items } } });
            },
          })
        : undefined;
  }

  get store() {
    return this.options.store;
  }

  get relocation() {
    return this.options.gateway?.relocation;
  }

  get identity(): LinkIdentity {
    return this[computersState].identity;
  }

  /** Where linked computers reach this one (network access). */
  get addresses() {
    return this.options.network.origins();
  }

  routes = (router: ConnectRouter) =>
    router.service(link.ComputerLinkService, {
      pair: async (request, context) =>
        computerGuard(async () => {
          if (!this[computersState].ready || this[computersState].stopped)
            throw new ConnectError("Computer link is starting or stopping. Try again.", Code.Unavailable);

          if (!request.hello || request.hello.nodeId === this[computersState].identity.node_id)
            throw new ConnectError("Choose another computer", Code.InvalidArgument);
          await this.store.pair(
            request.secret,
            request.hello,
            context.values.get(remoteCertificate),
            request.shareConfig ?? true,
          );
          void this[computersState].lan?.refresh().catch(backgroundFailure("Could not refresh LAN discovery"));

          for (const c of this[computersState].active.get(request.hello.nodeId) ?? []) {
            c.retiring = true;
            c.close();
          }

          this.reads.connected(request.hello.nodeId);
          this[computersState].retry.delete(request.hello.nodeId);
          this[computersState].identityChecks.delete(request.hello.nodeId);

          return create(link.PairResponseSchema, {
            hello: wireHello(this.hello()),
            shareConfig: (await this.store.peer(request.hello.nodeId))!.share_config,
          });
        }),
      connect: (request, context) => computersAccept(this, request, context),
      connectPreview: (request, context) => acceptPreview(this, request, context),
    });
}

for (const methods of [computersPresenceMethods, computersMirrorsMethods, computersRemoteMethods]) {
  const descriptors = Object.getOwnPropertyDescriptors(methods);

  for (const descriptor of Object.values(descriptors)) descriptor.enumerable = false;
  Object.defineProperties(LinkedComputers.prototype, descriptors);
}
