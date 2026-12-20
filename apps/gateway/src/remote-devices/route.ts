import { coreBackgroundFailure } from "../core/core-broadcast.ts";
import { detachDatabaseScope } from "../database-runner.ts";
import { create } from "@bufbuild/protobuf";
import { AgentTool, ui, type AgentToolSessionDefaults } from "@canopy/contracts";
import { num, objectsOf, str, type JsonObject } from "@canopy/domain/json";
import { withDeviceArtifacts } from "../device-artifacts/index.ts";
import { coreSettings } from "../core/core-settings.ts";
import { coreState } from "../core/core-context.ts";
import { permissionChanges } from "../core/turn-permission-state.ts";
import type { GatewayCore } from "../core/core.ts";
import type { WorkerConnection } from "../worker-link/index.ts";
import {
  approve,
  auditDevice,
  checkDeviceTarget,
  checkScope,
  currentLink,
  DeviceRefusal,
  type DeviceScope,
} from "./access.ts";
import {
  catalog,
  discoveryResult,
  hostsFor,
  inspectHosts,
  nativeArguments,
  promptTarget,
  publicDevice,
  requireSelection,
  selectDevice,
  type DeviceChoice,
  type DeviceHost,
} from "./catalog.ts";
import { DeviceLeases, type DeviceLease } from "./leases.ts";
import { DeviceUncertain } from "./errors.ts";
import type { Invocation } from "./requests.ts";
import { checkedDeviceResult } from "./results.ts";

const discovery = new Set(["devices", "doctor", "capabilities"]);
const acquisition = new Set(["acquire_device", "boot"]);
const release = new Set(["release_device", "shutdown"]);
const transfers = new Set(["install", "reinstall", "screenshot", "record"]);
const appOperations = new Set(["install", "reinstall", "open"]);
const reportedTurn = new WeakMap<DeviceLease, string>();
const result = (data: JsonObject) => JSON.stringify({ content: [{ type: "text", text: JSON.stringify(data) }] });

interface Decision {
  hosts: DeviceHost[];
  input: Record<string, string>;
  choice?: DeviceChoice;
  defaults?: AgentToolSessionDefaults;
  boot: boolean;
  timeoutMs: number;
}

export class DeviceRoute {
  lease: DeviceLease | undefined;
  readonly signal: AbortSignal;
  readonly buildPlatform: string;
  constructor(
    readonly core: GatewayCore,
    readonly leases: DeviceLeases,
    readonly scope: DeviceScope,
    readonly invocation: Invocation,
    readonly watch: (worker: WorkerConnection) => void,
  ) {
    this.lease = leases.get(scope.threadId);
    this.signal = invocation.controller.signal;
    this.buildPlatform = ["install", "reinstall"].includes(invocation.name)
      ? /\.(?:apk|aab)$/i.test(str(invocation.args["appPath"]))
        ? "android"
        : "ios"
      : "";
  }

  async #choose(): Promise<Decision> {
    const { name, args } = this.invocation;
    const lease = this.lease;
    const buildPlatform = this.buildPlatform;
    const base = { boot: false, timeoutMs: 0 };

    if (lease) {
      this.leases.assertCurrent(lease);

      if (
        lease.state !== "active" ||
        lease.scope.source !== this.scope.source ||
        lease.scope.projectId !== this.scope.projectId ||
        lease.scope.moduleRevision !== this.scope.moduleRevision
      ) {
        this.leases.retireInBackground(lease);
        throw new DeviceRefusal("The previous Device reservation changed. Acquire a device again.");
      }

      if (name !== "devices") {
        requireSelection(lease, args);

        return { ...base, hosts: [lease.host], choice: lease, input: promptTarget(lease, args) };
      }
    }

    const browse = discovery.has(name);
    const needsTarget = !lease && !browse && !release.has(name);
    const hosts = await hostsFor(this.core, this.scope, needsTarget);
    this.signal.throwIfAborted();

    if (lease) this.leases.checkHost(lease, hosts);

    if (!hosts.length)
      throw new DeviceRefusal("No connected worker currently grants Agent Device access to this thread.");

    if (browse)
      return {
        ...base,
        hosts,
        input: {
          action: "Inspect available mobile devices",
          workers: hosts
            .map((host) => host.name)
            .join(", ")
            .slice(0, 512),
        },
      };

    if (release.has(name)) {
      if (args["device"] || args["udid"] || args["serial"])
        throw new DeviceRefusal("This thread has no reserved device.");

      return { ...base, hosts, input: { action: "Release this thread's device" } };
    }

    const defaults = (await coreSettings(this.core, (store) => store.user(this.core[coreState].options.userId)))
      .agentToolDefaults;

    const wait = acquisition.has(name);
    const boot = wait && (args["boot"] === undefined ? defaults?.device?.allowBoot !== false : args["boot"] === true);

    const timeoutMs = wait
      ? num(args["timeoutMs"]) || (defaults?.device?.acquireTimeoutSeconds ?? 60) * 1000
      : base.timeoutMs;

    const choice = selectDevice(catalog(hosts), args, {
      fallbackPlatform: defaults?.device?.platform ?? "",
      boot,
      wait,
      buildPlatform,
    });

    return {
      hosts: [choice.host],
      choice,
      input: promptTarget(choice, args),
      boot,
      timeoutMs,
      ...(defaults && { defaults }),
    };
  }

  #assertLive(decision: Decision, publishing = false) {
    this.signal.throwIfAborted();

    if (Date.now() >= this.invocation.expires) throw new DeviceRefusal("The Device request expired.");

    if (
      publishing &&
      permissionChanges(this.core[coreState].options.runtime).get(this.scope.threadId)?.turnId ===
        this.invocation.call.turnId
    )
      throw new DeviceRefusal("The turn's Device permissions changed.");

    if (this.lease) {
      this.leases.assertCurrent(this.lease);

      if (
        this.buildPlatform &&
        (this.lease.device.canInstall === false || this.lease.device.platform !== this.buildPlatform)
      )
        throw new DeviceRefusal("Installation is unavailable on the reserved device.");
    }

    if (
      !currentLink(this.core, this.scope.source) ||
      decision.hosts.some(
        (host) =>
          !currentLink(this.core, host.worker) || (publishing && !this.core.agentTools.inventories.pinned(host.worker)),
      )
    )
      throw new DeviceRefusal("A Device worker or its tool is no longer available.");
  }

  async #check(decision: Decision, publishing?: boolean): Promise<string> {
    this.#assertLive(decision);
    const { turnId } = this.invocation.call;
    let mode: string;

    if (decision.choice) {
      mode = this.lease
        ? await this.leases.authorize(this.lease, turnId, publishing)
        : await checkDeviceTarget(this.core, this.scope, decision.choice, turnId, publishing);
    } else {
      const hosts = await hostsFor(this.core, this.scope);

      if (this.lease) this.leases.checkHost(this.lease, hosts);
      inspectHosts(hosts, decision.hosts);
      mode = await checkScope(this.core, this.scope, turnId, publishing);
    }

    this.#assertLive(decision);

    return mode;
  }

  #activity(lease: DeviceLease) {
    const { call } = this.invocation;

    const value = create(ui.ThreadAutomationActivitySchema, {
      id: call.callId,
      turnId: call.turnId,
      tool: AgentTool.DEVICE,
      workerId: this.scope.source.workerId,
      executorWorkerId: lease.host.workerId,
      deviceId: lease.device.id,
      platform: lease.device.platform,
      deviceLeaseId: lease.leaseId,
      reportsCompletion: true,
    });

    const publish = (update: ui.ThreadUpdate["change"]) =>
      this.core.hub.publishThread(call.threadId, create(ui.ThreadUpdateSchema, { change: update }));

    this.core.hub.previewSources.start(
      call.threadId,
      value,
      this.scope.source,
      this.invocation.expires,
      lease.lifetime.signal,
    );
    publish({ case: "automationActivity", value });

    return () => {
      if (
        lease.state === "active" &&
        currentLink(this.core, lease.host.worker) &&
        currentLink(this.core, this.scope.source)
      )
        publish({ case: "automationActivityFinished", value });
      else publish({ case: "automationActivityReset", value: call.callId });
    };
  }

  async #execute(decision: Decision, authorize: () => Promise<void>): Promise<string> {
    const { name, args, call, expires } = this.invocation;

    if (discovery.has(name)) {
      if (decision.choice && this.lease) {
        await this.leases.status(this.lease);

        return result(discoveryResult(name, [this.lease], args));
      }

      const current = await hostsFor(this.core, this.scope, true);
      inspectHosts(current, decision.hosts);
      const inspected = new Set(decision.hosts.map((host) => host.worker));

      return result(discoveryResult(name, catalog(current.filter((host) => inspected.has(host.worker))), args));
    }

    if (release.has(name)) {
      if (this.lease) {
        const lease = this.lease;
        await authorize();
        this.lease = undefined;

        if (!(await this.leases.retire(lease))) throw new DeviceUncertain();
      }

      return result({ released: true });
    }

    if (!decision.choice) throw new DeviceRefusal("Choose an available device.");

    if (!this.lease) {
      this.lease = await this.leases.acquire(
        this.scope,
        decision.choice,
        call.callId,
        decision,
        this.signal,
        authorize,
      );
    } else {
      await this.leases.status(this.lease);
    }

    const lease = this.lease;

    const finish = this.#activity(lease);

    try {
      if (acquisition.has(name)) return result({ device: publicDevice(lease), reserved: true });

      return await withDeviceArtifacts(
        {
          source: this.scope.source,
          target: lease.host.worker,
          threadId: call.threadId,
          turnId: call.turnId,
          leaseId: lease.leaseId,
          projectId: this.scope.projectId ?? "",
          callId: call.callId,
          name,
          args: nativeArguments(decision.choice, args),
          signal: AbortSignal.any([this.signal, lease.lifetime.signal]),
          authorize,
        },
        async (mapped) => {
          // Staging a build or an output can outlast an ordinary reservation. Controls already checked this lease.
          if (transfers.has(name)) await this.leases.status(lease);
          await authorize();

          return this.leases.call(
            lease,
            call.callId,
            name,
            JSON.stringify(mapped),
            this.signal,
            Math.max(1, expires - Date.now()),
          );
        },
      );
    } finally {
      finish();
    }
  }

  /** During long native calls and transfers, revoke in-flight access as well as refusing subsequent commands. */
  #monitor(authorize: () => Promise<void>) {
    let checking = false;
    let running = true;
    let checkedLeaseAt = Date.now();

    const check = async () => {
      if (checking || !running) return;
      checking = true;

      try {
        await authorize();
        const lease = this.lease;

        if (running && lease && Date.now() - checkedLeaseAt >= 10_000) {
          await this.leases.status(lease);
          checkedLeaseAt = Date.now();
        }
      } catch {
        if (running) this.invocation.controller.abort();
      } finally {
        checking = false;
      }
    };

    const timer = setInterval(() => void detachDatabaseScope(() => check()), 1000);
    timer.unref();

    return () => {
      running = false;
      clearInterval(timer);
    };
  }

  #locationToReport() {
    const { name, args, call } = this.invocation;
    const lease = this.lease;

    if (!lease || lease.host.local || discovery.has(name)) return;

    const report =
      reportedTurn.get(lease) !== call.turnId ||
      acquisition.has(name) ||
      appOperations.has(name) ||
      (name === "batch" && objectsOf(args["steps"]).some((step) => step["command"] === "open"));

    return report ? lease : undefined;
  }

  async run() {
    const { name, call } = this.invocation;
    let executorId = "";

    const audit = (outcome: Parameters<typeof auditDevice>[5]) =>
      auditDevice(this.core, this.scope, call, name, executorId, outcome);

    try {
      const decision = await this.#choose();
      this.invocation.inspecting = decision.hosts.map((host) => host.worker);

      for (const worker of this.invocation.inspecting) this.watch(worker);
      executorId = decision.choice?.host.workerId ?? "";

      const authorize = await approve(this.core, call, name, decision.input, (publishing) =>
        this.#check(decision, publishing),
      );

      await audit("admitted");
      await authorize();
      const stop = this.#monitor(authorize);

      try {
        const json = await this.#execute(decision, authorize);

        // An effect may already have succeeded when its result becomes unreadable or loses authorization.
        try {
          const location = this.#locationToReport();
          const response = checkedDeviceResult(call.callId, json, location?.host);
          this.#assertLive(decision);
          await audit(response.isError ? "failed" : "completed");

          await this.scope.source.sendAuthorizedResult(call.callId, this.signal, {
            authorize: () => authorize(true),
            read: () => {
              this.#assertLive(decision, true);

              return response;
            },
          });

          if (location) reportedTurn.set(location, call.turnId);
        } catch (error) {
          if (!discovery.has(name)) throw new DeviceUncertain();
          throw error;
        }
      } finally {
        stop();
      }
    } catch (error) {
      await audit(error instanceof DeviceUncertain ? "uncertain" : "failed").catch(
        coreBackgroundFailure(this.core, "Could not audit the failed remote device call"),
      );
      throw error;
    }
  }
}
