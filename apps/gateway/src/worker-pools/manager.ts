import { boatAutoImage } from "@canopy/domain/pool-editor";
import { automaticBoatDriver } from "./drivers/boat-auto.ts";
import { checkPoolNetwork, savePoolTailscale } from "./connection.ts";
import { PoolNetworkError } from "./network-error.ts";
import { BoatSetupError } from "./drivers/boat-base.ts";
import { dockerAvailable, validateDockerHost } from "./docker-host.ts";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { SqlClient } from "effect/sql";
import { Schema } from "effect";
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import type { WorkerConnection } from "../worker-link/index.ts";
import type { GatewayCore } from "../core/core.ts";
import { coreLog } from "../core/core-broadcast.ts";
import { detachDatabaseScope } from "../database-runner.ts";
import { InvalidError } from "../errors.ts";
import type { TaskActor } from "./automation.ts";
import { requestTask, verifyTask, type Delegation } from "./task.ts";
import { requireAdapter } from "./configuration-input.ts";
import { GitReadError } from "./git-wire.ts";
import { PoolCatalog } from "./catalog.ts";
import type { ManagedAccess, PoolDriver, PoolTemplate } from "./driver.ts";
import { loadPoolTemplates } from "./templates.ts";
import { boatDriver } from "./drivers/boat.ts";
import { dockerDriver } from "./drivers/docker.ts";
import { externalDriver } from "./drivers/external.ts";
import { builtinDriver } from "./drivers/builtin/index.ts";
import { poolActivity } from "./activity.ts";
import { beginTrial, checkProfile, dispatch, enqueue, wake } from "./dispatch.ts";
import { asLease, PoolStore, templateHash, type Lease } from "./store.ts";
import { PoolLifecycle } from "./lifecycle.ts";

function driver(store: PoolStore, t: PoolTemplate, access?: ManagedAccess): PoolDriver {
  if (t.driver === "docker") return dockerDriver(store, t, access);

  if (t.driver === "external") return access?.builtin ? builtinDriver(store, t, access) : externalDriver(t, access);

  if (access && t.image === boatAutoImage) return automaticBoatDriver(store, t, access.credentials["apiKey"]!);

  if (access) return boatDriver(t, access.credentials["apiKey"]!);
  const path = process.env["CANOPY_BOAT_API_KEY_FILE"];

  if (!path || !isAbsolute(path)) throw new InvalidError("Configure the Boat API key on the gateway first.");

  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);

    try {
      const file = fstatSync(fd);

      if (file.isFile() && file.size <= 4096 && (process.platform === "win32" || !(file.mode & 0o077))) {
        const key = readFileSync(fd, "utf8").trim();

        if (/^[!-~]+$/.test(key)) return boatDriver(t, key);
      }
    } finally {
      closeSync(fd);
    }
  } catch {
    // Keep paths and file errors on the gateway.
  }

  throw new InvalidError("Check the Boat API key file and its permissions on the gateway.");
}

const uuid = Schema.is(Schema.String.check(Schema.isUUID()));
const provisioning = ["queued", "creating", "enrolling", "copying"];

type Flight = { controller: AbortController; promise: Promise<void> };

export class WorkerPools {
  readonly store: PoolStore;
  readonly catalog: PoolCatalog;
  private readonly flights = new Map<string, Flight>();
  private readonly due = new Map<string, number>();
  private timer?: ReturnType<typeof setInterval>;
  private checking: Promise<void> | undefined;
  private closing = false;

  constructor(
    readonly core: GatewayCore,
    templates = loadPoolTemplates(),
    private readonly provision: (t: PoolTemplate, access?: ManagedAccess) => PoolDriver = (t, access) =>
      driver(this.store, t, access),
    now = Date.now,
    private readonly waitForLink = () => Bun.sleep(60),
  ) {
    this.store = new PoolStore(core, now);
    this.catalog = new PoolCatalog(this.store, templates);
  }

  list() {
    return this.catalog.list();
  }

  async save(policy: ui.WorkerPoolPolicy) {
    await this.store.actions.transaction(async () => {
      const definition = await this.catalog.resolve(policy.poolId);

      if (policy.enabled) {
        requireAdapter(definition.access);
        await validateDockerHost(this.store, definition.access);
        this.provision(definition.template, definition.access);
        await checkProfile(this.store, definition.template);
      }

      await this.catalog.updatePolicy(definition, policy);
    });
    this.kick();

    return this.list();
  }

  async saveTailscale(input: ui.PoolTailscaleRequest, signal?: AbortSignal) {
    await savePoolTailscale(this.store, input, signal);

    return this.list();
  }

  async configure(input: ui.PoolConfiguration) {
    await this.catalog.save(input);
    this.kick();

    return this.list();
  }

  async remove(ref: ui.PoolReference) {
    await this.catalog.remove(ref);

    return this.list();
  }

  async check(input: ui.PoolConfiguration) {
    const { template, access } = await this.catalog.validate(input);
    const driver = this.provision(template, access);

    if (!driver.probe) throw new InvalidError("Connection checks aren’t available for this pool.");

    await checkPoolNetwork(this.store, template);

    return create(ui.PoolCheckResultSchema, { message: await driver.probe() });
  }

  async test(input: ui.TestPoolWorkerRequest) {
    const { store } = this;
    const { clientRequestId, poolId, revision } = input;

    if (!input.confirmed || !uuid(clientRequestId) || !uuid(revision))
      throw new InvalidError("Confirm the cost before starting a test worker.");

    const lease = await store.actions.transaction(async () => {
      const { template, access, revision: current } = await this.catalog.resolve(poolId);

      if (current !== revision) throw new InvalidError("The pool changed. Reopen it before testing.");

      const [previous] = await store.actions.run(
        SqlClient.SqlClient.use(
          (sql) => sql<Lease>`
        SELECT * FROM worker_pool_leases WHERE owner_user_id=${store.owner} AND trial_request_id=${clientRequestId}`,
        ),
      );

      if (previous) {
        if (previous.pool_id !== poolId || previous.template_hash !== templateHash(template))
          throw new InvalidError("This test request belongs to a different configuration.");

        return previous;
      }

      requireAdapter(access);

      await validateDockerHost(store, access, true);

      return beginTrial(store, template, clientRequestId, this.provision(template, access).reservation?.initial);
    });

    this.kick();

    return asLease(lease);
  }

  async request(input: ui.RequestPoolWorkerRequest, delegation?: Delegation) {
    if (
      !uuid(input.clientRequestId) ||
      !uuid(input.projectId) ||
      !uuid(input.sourceWorkspaceId) ||
      !/^[a-f0-9]{64}$/.test(input.revision)
    )
      throw new InvalidError("Review the project before requesting a worker.");
    const { template: t, access, revision } = await this.catalog.resolve(input.poolId);

    if (revision !== input.poolRevision) throw new InvalidError("The pool changed. Review the project and pool again.");
    requireAdapter(access);
    this.provision(t, access);
    const row = await enqueue(this.store, t, input, delegation);
    this.kick();

    return asLease(row);
  }

  automationPools(actor?: TaskActor) {
    return this.catalog.automationPools(actor);
  }

  verifyTask(callId: string, workerId: string, actor: TaskActor) {
    return verifyTask(this, callId, workerId, actor);
  }

  async allocateForTask(
    poolId: string,
    projectId: string,
    sourceWorkspaceId: string,
    signal: AbortSignal | undefined,
    clientRequestId: string,
    actor: TaskActor,
  ) {
    const unwatch = this.store.pending.watch(clientRequestId, actor, signal);

    try {
      const lease = await requestTask(this, poolId, projectId, sourceWorkspaceId, signal, clientRequestId, actor);

      const limit = Number(lease.createdMs) + 600_000;

      while (!signal?.aborted && !this.closing && this.store.now() < limit) {
        const row = await this.store.get(lease.id);

        if (row.state === "ready") {
          await this.verifyTask(clientRequestId, row.worker_id ?? "", actor);

          return asLease(row);
        }

        if (!provisioning.includes(row.state))
          throw new InvalidError(row.error || "The worker is no longer available.");
        await Bun.sleep(500);
      }

      unwatch();
      const current = await this.store.get(lease.id);

      if (!this.closing && provisioning.includes(current.state) && !(await this.store.pending.admitted(current)))
        await this.manage(lease.id, "cancel");
      throw new InvalidError("Worker preparation timed out or was cancelled.");
    } finally {
      unwatch();
    }
  }

  async manage(id: string, action: string, signal?: AbortSignal) {
    const { store } = this;
    let observed: Lease | undefined;
    let pendingLink: WorkerConnection | undefined;

    // A worker can report ready while its reconnect messages are still draining.
    // Wait outside SQLite and retry only the read-only admission check.
    const attempt = () =>
      store.actions.transaction(async () => {
        signal?.throwIfAborted();
        const row = await store.get(id);

        if (
          observed &&
          (row.state !== observed.state ||
            row.updated_ms !== observed.updated_ms ||
            row.worker_id !== observed.worker_id ||
            row.resource !== observed.resource ||
            row.template_hash !== observed.template_hash)
        )
          throw new InvalidError("This worker changed. Refresh and try again.");
        const { template: t, access } = await this.catalog.resolve(row.pool_id);

        if (templateHash(t) !== row.template_hash) throw new InvalidError("Restore the original pool template first.");

        if (action === "cancel" && provisioning.includes(row.state))
          return store.move(row, row.state === "queued" ? "deleted" : "deleting", {
            error: row.trial_request_id ? "Test cancelled." : "",
          });

        if (action === "resume" && row.state === "stopped") {
          await validateDockerHost(store, access, true);

          return wake(store, t, row, false, true);
        }

        if (action === "delete" && row.state === "warm") return store.move(row, "deleting");

        if (row.worker_id && (row.state === "ready" || row.state === "stopped")) {
          const activity = await poolActivity(this.core, row.worker_id);
          signal?.throwIfAborted();

          const link = this.core.link.connections.get(row.worker_id);

          if (observed && (!link?.isOpen || link !== pendingLink))
            throw new InvalidError("The worker connection changed. Refresh and try again.");

          if (activity.linkOnly && link?.isOpen && (action === "stop" || action === "delete")) {
            observed = row;
            pendingLink = link;

            return;
          }

          if (activity.busy) throw new InvalidError("Wait for this worker to finish its work first.");

          if (action === "stop" && row.state === "ready") return store.move(row, "stopping");

          if (action === "delete") return store.move(row, "deleting");
        }

        throw new InvalidError("That action isn’t available in the worker’s current state.");
      });

    let result = await attempt();

    for (let i = 0; !result && i < 4; i++) {
      await this.waitForLink();
      result = await attempt();
    }

    if (!result) throw new InvalidError("Wait for this worker to finish its work first.");

    if (action === "cancel") this.flights.get(id)?.controller.abort();
    this.due.delete(id);
    this.kick();

    return asLease(result);
  }

  private kick() {
    if (!this.timer || this.closing || this.checking) return;
    this.checking = detachDatabaseScope(() => this.tick())
      .catch(() => coreLog(this.core, "Worker pool refresh failed. Retrying."))
      .finally(() => {
        this.checking = undefined;
      });
  }

  start() {
    if (this.timer) return;
    this.closing = false;
    this.timer = setInterval(() => this.kick(), 2000);
    this.kick();
  }

  async stop() {
    this.closing = true;
    clearInterval(this.timer);
    delete this.timer;
    await this.checking;

    for (const flight of this.flights.values()) flight.controller.abort();
    await Promise.all([...this.flights.values()].map((f) => f.promise));
    await this.store.tunnels.shutdown();
  }

  async tick() {
    const scheduled = await this.store.scheduledPools();

    if (!scheduled.size) {
      this.due.clear();

      return;
    }

    const runtimes = new Map<string, { t: PoolTemplate; driver: PoolDriver; hostOnline: boolean }>();

    for (const id of scheduled) {
      if (this.closing) return;

      try {
        const { template: t, access } = await this.catalog.resolve(id);
        requireAdapter(access);

        const runtime = { t, driver: this.provision(t, access), hostOnline: dockerAvailable(this.store, access) };
        runtimes.set(id, runtime);
        await dispatch(this.store, t, runtime.hostOnline, runtime.driver.reservation?.initial);
      } catch {
        coreLog(this.core, "Worker pool dispatch failed for " + id);
      }
    }

    const active = await this.store.active();
    const ids = new Set(active.map((row) => row.id));

    for (const id of this.due.keys()) if (!ids.has(id)) this.due.delete(id);

    for (const row of active) {
      if (this.closing) return;
      const runtime = runtimes.get(row.pool_id);

      if (
        !runtime ||
        row.template_hash !== templateHash(runtime.t) ||
        row.state === "queued" ||
        this.flights.has(row.id)
      )
        continue;

      if ((this.due.get(row.id) ?? 0) > this.store.now()) continue;
      const controller = new AbortController();

      const driver = runtime.driver.withSignal?.(controller.signal) ?? runtime.driver;
      const lifecycle = new PoolLifecycle(this.core, this.store, runtime.t, driver, runtime.hostOnline);

      const promise = this.advance(lifecycle, row, controller.signal)
        .catch(() => coreLog(this.core, "Worker pool reconciliation failed for " + row.id))
        .finally(() => this.flights.delete(row.id));

      this.flights.set(row.id, { controller, promise });
    }
  }

  private async advance(runtime: PoolLifecycle, row: Lease, signal: AbortSignal) {
    try {
      const changed = await runtime.step(row, signal);

      if (!changed && ["warm", "ready", "stopped", "deleting"].includes(row.state))
        this.due.set(row.id, this.store.now() + (["warm", "deleting"].includes(row.state) ? 30000 : 5000));
      else this.due.delete(row.id);
    } catch (cause) {
      if (signal.aborted) return;
      await runtime.failed(
        row,
        cause instanceof GitReadError || cause instanceof BoatSetupError || cause instanceof PoolNetworkError
          ? cause
          : undefined,
      );
      this.due.set(row.id, this.store.now() + (["deleting", "stopping", "stopped"].includes(row.state) ? 30000 : 2000));
    }
  }
}
