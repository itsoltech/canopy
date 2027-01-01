import { diagnosticsLinks, workerResources } from "./link-snapshots.ts";
import { diagnosticsGrants, setDiagnosticsGrant } from "./grants.ts";
import { detachDatabaseScope } from "../database-runner.ts";
import { create } from "@bufbuild/protobuf";
import { snapshotLimits } from "./losses.ts";
import { ui, type WorkerMessage } from "@canopy/contracts";
import { CANOPY_VERSION } from "@canopy/domain/release/version";
import { Code, ConnectError } from "@connectrpc/connect";
import type { DiagnosticsHost } from "./ports.ts";
import type { WorkerConnection } from "../worker-link/connection.ts";
import { RpcCollector } from "./collector.ts";
import { RPC_METHODS, LINKED_METHODS, COMMAND_METHODS, MAX_METHODS, methodId } from "./registry.ts";
import { diagnosticsInterceptor } from "./interceptor.ts";
import { rpcSnapshot, windowMinutes, type DiagnosticsViewCache } from "./snapshot.ts";
import { DiagnosticsStore } from "./store.ts";
import { DiagnosticsPersistence } from "./persistence.ts";
import { DiagnosticsPeers } from "./peers.ts";
import { Findings } from "./findings.ts";
import { LinkDiagnostics } from "./links.ts";
import { BucketBudget } from "./buckets.ts";
import { callKey, sortCalls, METRIC_DEFINITIONS } from "@canopy/domain/diagnostics";
import { diagnosticsResponse } from "./response.ts";
import { DiagnosticsHistory } from "./history.ts";
import { ProcessDiagnostics } from "./process.ts";
import { IngestDiagnostics } from "./ingest.ts";
import { WorkerCatalog } from "./worker-catalog.ts";
import { ClientDiagnostics } from "./clients.ts";
import { DiagnosticsActions } from "./actions.ts";
import { DiagnosticsLogs } from "./log-jobs.ts";
import { DiagnosticsTracing } from "./tracing.ts";
import { GatewayStorage } from "./storage.ts";
import { workerStorageState, restoreDiagnosticsState } from "./worker-storage-state.ts";

import { validateDiagnostics } from "./validate.ts";

export class DiagnosticsService {
  readonly #host: DiagnosticsHost;
  readonly collector = new RpcCollector([...RPC_METHODS, ...LINKED_METHODS, ...COMMAND_METHODS]);
  readonly interceptor = diagnosticsInterceptor(this.collector);
  readonly resources: ProcessDiagnostics;
  readonly ingest = new IngestDiagnostics(this.collector);
  readonly findings = new Findings();
  readonly links = new Map<string, LinkDiagnostics>();
  readonly peers: DiagnosticsPeers;
  readonly linkBudget = new BucketBudget(2 * 1024 * 1024);
  persistence: DiagnosticsPersistence | undefined;
  history: DiagnosticsHistory | undefined;
  #timer: ReturnType<typeof setInterval> | undefined;
  #minute = 0;
  #unsubscribe: (() => void) | undefined;
  #snapshots = new Map<number, DiagnosticsViewCache>();
  readonly workers: WorkerCatalog;
  #cacheSavedAt = 0;
  readonly clients: ClientDiagnostics;
  readonly actions: DiagnosticsActions;
  readonly logs: DiagnosticsLogs;
  readonly tracing: DiagnosticsTracing;
  readonly storage: GatewayStorage;

  constructor(host: DiagnosticsHost) {
    this.#host = host;
    this.collector.enabled = host.diagnosticsEnabled ?? true;
    this.collector.gatewayEnabled = host.gatewayDiagnosticsEnabled ?? true;

    // Hub's fixed scalar fan-out accumulator shares the existing collector allowance.
    if (this.collector.enabled && this.collector.gatewayEnabled) this.collector.budget.reserve(256);

    // Durable baseline IDs and reset metadata stay inside the original fixed collector allowance.
    if (this.collector.enabled) this.collector.budget.reserve(8 * 1024);
    this.resources = new ProcessDiagnostics(this.collector, host.runtime);
    this.peers = new DiagnosticsPeers(host);
    this.workers = new WorkerCatalog(host);
    this.actions = new DiagnosticsActions(host, this);
    this.logs = new DiagnosticsLogs(host, () =>
      this.local(create(ui.ComputerDiagnosticsRequestSchema, { windowMinutes: 15, limit: 16 })),
    );
    this.tracing = new DiagnosticsTracing(host, this.collector);
    this.storage = new GatewayStorage(host.runtime, host.userId, host.diagnosticsStorage);
    this.clients = new ClientDiagnostics(
      this.collector,
      () => this.persistence?.epoch ?? this.collector.session,
      () => this.persistence?.ready ?? false,
      host.clientDiagnosticsEnabled ?? true,
    );
  }

  get workerDiagnosticsEnabled() {
    return this.#host.workerDiagnosticsEnabled ?? true;
  }

  grants() {
    return diagnosticsGrants(this.#host);
  }

  setGrant(request: ui.DiagnosticsGrantRequest) {
    return setDiagnosticsGrant(this.#host, this.logs.home, request);
  }

  async start() {
    if (this.logs.enabled)
      void detachDatabaseScope(() =>
        this.logs.initialise().catch(this.#host.backgroundFailure("Could not initialize diagnostics log collection")),
      );

    if (!this.collector.enabled) return;

    if (this.#timer) return;
    this.resources.start();
    const computer = this.#host.computers?.hello().nodeId ?? "local";
    this.persistence = new DiagnosticsPersistence(
      new DiagnosticsStore(this.#host.runtime, this.#host.userId, computer),
      this.collector,
      {
        ready: () => {
          for (const link of this.links.values()) link.resume();
        },
        state: () => ({
          findings: [...this.findings.states.values()],
          watermarks: [],
          peerOverviews: this.#peerState(),
          workerStorage: workerStorageState(this.links.values()),
        }),
        saved: (state) => {
          if (state.peerOverviews.length) this.#cacheSavedAt = Date.now();
        },
        restore: (state) => restoreDiagnosticsState(this, state),
        restoreProcess: (process, at) => {
          const [kind, target] = process.processId.split(":");

          if (target && (kind === "worker" || kind === "computer"))
            this.link(target, kind)?.collector.restore(process, at);
        },
        processes: (at) =>
          [...this.links.values()].flatMap((link) => {
            const value = link.rollup(at);

            return value ? [value] : [];
          }),
        takeCheckpoints: (at) => this.clients.takeCheckpoints(at),
      },
    );
    this.#unsubscribe = this.#host.computers?.subscribe((change) => {
      this.peers.invalidate(change.nodeId, change.removed);

      if (change.removed) void detachDatabaseScope(() => this.logs.revoke(change.nodeId));
    });
    this.#timer = setInterval(() => this.tick(), 5000);
    this.#timer.unref();
    void detachDatabaseScope(this.#refreshPeerCatalog);
    void detachDatabaseScope(() => this.workers.refresh());
    this.history = new DiagnosticsHistory(this.persistence.store, (process, id) =>
      process === "gateway" ? this.collector.methods.has(id) : this.links.has(process) && id >= 1 && id <= 3,
    );

    for (const link of this.links.values()) link.restoring = true;
    void detachDatabaseScope(() => this.persistence?.start());
  }

  link(target: string, kind: "worker" | "computer") {
    const key = `${kind}:${target}`;
    let value = this.links.get(key);

    if (!value && this.links.size < 16) {
      value = new LinkDiagnostics(target, kind, this.linkBudget);
      value.resetAt = this.persistence?.baselines.get(key) ?? 0;
      value.restoring = this.persistence ? !this.persistence.ready : false;
      this.links.set(key, value);
    }

    return value;
  }

  workerMessage(connection: WorkerConnection, message: WorkerMessage) {
    if (!this.collector.enabled) return message.payload.case === "diagnostics";

    if (message.payload.case === "threadEvent") this.ingest.receive(connection, message.payload.value);
    const link = this.link(connection.workerId, "worker");

    if (message.payload.case === "heartbeat") link?.heartbeat();

    if (message.payload.case === "diagnostics") {
      if (!this.workerDiagnosticsEnabled || !connection.hello.capabilities.includes("worker_diagnostics_v1")) {
        message.payload.value.measures = [];
        message.payload.value.workerMeasuresSupported = false;
        message.payload.value.storage = undefined;
        message.payload.value.hostResources = undefined;
      }

      if (connection.hello.capabilities.includes("diagnostics_v1")) link?.report(message.payload.value, connection);

      return true;
    }

    return false;
  }

  sync(target: string, id: number, value: number) {
    if (this.collector.enabled && this.workerDiagnosticsEnabled)
      this.link(target, "computer")?.collector.measure(id, value);
  }

  syncWatch(target: string, delta: number) {
    if (!this.collector.enabled || !this.workerDiagnosticsEnabled) return;
    const link = this.link(target, "computer");

    if (!link) return;
    link.activeWatches = Math.max(0, link.activeWatches + delta);
    link.collector.measure(220, link.activeWatches);
  }

  command(kind: string) {
    return this.collector.start(methodId(`command:${kind}`));
  }

  tick() {
    this.collector.tick();
    const weight = this.resources.sample();
    this.ingest.sample(weight);
    const hub = this.#host.hubSnapshot();
    this.collector.measure(28, hub.threads, false, 0, weight);
    this.collector.measure(29, hub.overview, false, 0, weight);
    this.collector.measure(40, this.#host.computers?.diagnosticsWatches() ?? 0, false, 0, weight);
    this.collector.measure(34, hub.peakItems);
    this.collector.measure(34, hub.items, false, 0, weight);
    this.collector.measure(35, hub.peakBytes);
    this.collector.measure(35, hub.bytes, false, 0, weight);

    for (const link of this.links.values()) {
      link.collector.tick();

      if (link.kind === "computer" && this.workerDiagnosticsEnabled)
        link.collector.measure(220, link.activeWatches, false, 0, weight);
    }

    void detachDatabaseScope(this.#refreshPeerCatalog);
    void detachDatabaseScope(() => this.peers.tick());
    void detachDatabaseScope(() => this.workers.refresh());
    const minute = Math.floor(Date.now() / 60_000);

    if (minute !== this.#minute) {
      this.#minute = minute;
      this.findings.evaluate(
        this.local(create(ui.ComputerDiagnosticsRequestSchema, { windowMinutes: 15, limit: MAX_METHODS }), true),
        this.local(create(ui.ComputerDiagnosticsRequestSchema, { windowMinutes: 1, limit: MAX_METHODS }), true),
      );
      void detachDatabaseScope(() => this.persistence?.flush());
    }
  }

  local(request: ui.ComputerDiagnosticsRequest, internal = false) {
    const minutes = windowMinutes(request.windowMinutes);

    validateDiagnostics(request, internal);
    let cached = this.#snapshots.get(minutes);
    const now = this.collector.clock.utc();

    if (
      !cached ||
      (!request.overviewOnly && !cached.details) ||
      now - cached.at >= 5000 ||
      cached.restored !== this.collector.historyRevision ||
      (minutes === 1440 && cached.historical !== this.history?.revision)
    ) {
      cached = {
        at: now,
        restored: this.collector.historyRevision,
        historical: this.history?.revision,
        details: !request.overviewOnly,
        value: rpcSnapshot(
          this.collector,
          minutes,
          minutes === 1440 ? this.history?.values.get("gateway") : undefined,
          request.overviewOnly,
        ),
      };
      this.#snapshots.set(minutes, cached);
    }

    const own = cached.value;
    const limit = request.limit || 32;

    const calls = sortCalls(
      own.calls.filter((call) => !request.callKind || call.stream === (request.callKind === "stream")),
      request.sortBy || "method",
    );

    const page = request.methodKeys.length
      ? request.methodKeys.flatMap((key) => {
          const call = calls.find((value) => callKey(value) === key);

          return call ? [call] : [];
        })
      : calls.slice(request.offset, request.offset + limit);

    const revision = `${this.collector.session}:${this.persistence?.epoch ?? ""}:${Math.floor(cached.at / 5000)}:${minutes}:${request.offset}:${request.sortBy}:${request.callKind}:${request.methodKeys.join(",")}:${Number(request.overviewOnly)}`;
    const computer = this.#host.computers;
    const links = diagnosticsLinks(this, this.#host, minutes, request.overviewOnly);

    const result = create(ui.ComputerDiagnosticsSchema, {
      ...own,
      calls: request.overviewOnly ? [] : page,
      computerId: computer?.hello().nodeId ?? "local",
      name: computer?.hello().name ?? "This computer",
      appVersion: CANOPY_VERSION,
      status: "online",
      processSession: this.collector.session,
      epoch: this.persistence?.epoch ?? this.collector.session,
      epochStartedAtMs: BigInt(this.persistence?.epochStartedAt ?? 0),
      sampledAtMs: BigInt(cached.at),
      tracing: this.tracing.state(),
      tracingSupported: this.collector.enabled,
      sampleAgeMs: Math.max(0, now - cached.at),
      restoring: this.persistence?.restoring ?? false,
      persistedThroughMs: BigInt(this.persistence?.persistedThrough ?? 0),
      pendingMinutes: this.persistence?.pending.size ?? 0,
      persistenceStatus: this.persistence?.status ?? "not_started",
      links: links.values,
      findings: this.findings.snapshot(),
      totalMethods: calls.length,
      nextOffset: request.offset + limit < calls.length ? request.offset + limit : 0,
      revision,
      notModified: request.revision === revision,
      ...snapshotLimits(own, this.linkBudget, links.dropped, minutes === 1440 ? (this.history?.dropped ?? 0) : 0),
      detailsAvailable: !request.overviewOnly,
      windowMinutes: minutes,
      gatewayMeasuresSupported: this.collector.gatewayEnabled,
      gatewayMeasures: request.overviewOnly
        ? own.gatewayMeasures.filter((value) => value.metricId === 2)
        : own.gatewayMeasures.filter((measure) => METRIC_DEFINITIONS.get(measure.metricId)?.group !== "clients"),
      clientMeasures: request.overviewOnly
        ? []
        : own.gatewayMeasures.filter((measure) => METRIC_DEFINITIONS.get(measure.metricId)?.group === "clients"),
      database: request.overviewOnly ? [] : own.database,
      storage: this.storage.snapshot(),
    });

    return internal ? result : diagnosticsResponse(result, request);
  }

  async overview(request: ui.DiagnosticsRequest) {
    const minutes = windowMinutes(request.windowMinutes);
    await this.peers.catalog();

    if (request.workerResourcesOnly) return workerResources(this, this.#host);

    return create(ui.DiagnosticsSnapshotSchema, {
      computers: [
        await this.read(create(ui.ComputerDiagnosticsRequestSchema, { windowMinutes: minutes, overviewOnly: true })),
        ...this.peers.peers.map((peer) =>
          this.peers.view(
            peer,
            create(ui.ComputerDiagnosticsRequestSchema, { overviewOnly: true, windowMinutes: minutes }),
          ),
        ),
      ],
    });
  }

  async computer(request: ui.ComputerDiagnosticsRequest) {
    windowMinutes(request.windowMinutes);

    validateDiagnostics(request);

    if (!request.computerId || request.computerId === (this.#host.computers?.hello().nodeId ?? "local"))
      return this.read(request);
    await this.peers.catalog();
    const peer = this.peers.peers.find((value) => value.node_id === request.computerId);

    if (!peer) throw new ConnectError("Computer not found", Code.NotFound);

    return this.peers.view(peer, request);
  }

  async stop() {
    this.storage.close();
    await this.tracing.close();
    await this.logs.close();
    this.resources.stop();
    clearInterval(this.#timer);
    this.#timer = undefined;
    this.#unsubscribe?.();
    await this.persistence?.stop();
    this.peers.close();
  }

  async read(request: ui.ComputerDiagnosticsRequest) {
    if (windowMinutes(request.windowMinutes) === 1440 && this.history) {
      await this.history.load(this.collector.clock.utc());
    }

    return this.local(request);
  }

  #refreshPeerCatalog = () =>
    this.peers.catalog().catch(this.#host.backgroundFailure("Could not refresh the diagnostics peer catalog"));

  #peerState = () => (Date.now() - this.#cacheSavedAt < 300_000 ? [] : this.peers.persisted());
}
