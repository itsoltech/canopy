import { IMPORT_DIRECTORIES_CAPABILITY } from "@canopy/domain/import-look";
import {
  ACP_STEER_CAPABILITY,
  ACP_THREADS_CAPABILITY,
  ANTIGRAVITY_ACP_CAPABILITY,
} from "@canopy/domain/release/protocol";
import { create } from "@bufbuild/protobuf";
import { Provider, ui } from "@canopy/contracts";
import { SANDBOX_PROFILES_CAPABILITY } from "@canopy/domain/sandbox-profiles";
import { Effect } from "effect";
import { harnessOf, InstanceStore } from "../store/index.ts";
import { coreState, describeError, InvalidError } from "./core-context.ts";
import { providerAuthTarget } from "./provider-auth.ts";
import type { GatewayCore } from "./core.ts";
import { coreModelCatalogs, corePublishModels } from "./core-models.ts";
import { coreBackgroundFailure, coreBroadcastWorkers, coreRun } from "./core-broadcast.ts";
import { coreProxyMethods, type CoreProxyMethods } from "./core-proxies.ts";

export async function coreInstance(
  hostContext: GatewayCore,
  harness: Provider,
  id: string,
): Promise<ui.ProviderInstance> {
  const name = harnessOf(harness);

  if (!name) throw new InvalidError("Choose a provider.");

  return coreInstances(hostContext, (s) => s.get(name, id, hostContext[coreState].options.userId));
}

/** The stored configurations go to the workers (each answers ConfigApplied and a new model catalog). */
export async function coreConfigsChanged(hostContext: GatewayCore, workerIds: readonly string[]): Promise<void> {
  if (hostContext[coreState].actions.defer(() => coreConfigsChanged(hostContext, workerIds))) return;

  for (const workerId of workerIds) {
    const config = await coreRun(hostContext, (s) => s.workerConfig(workerId));

    if (config) hostContext.link.pushConfig(workerId, config);
    await hostContext.environment.sync(workerId);
  }

  await coreBroadcastWorkers(hostContext);
  coreProvidersChanged(hostContext);
}

export function coreProvidersChanged(hostContext: GatewayCore): void {
  hostContext.hub.publishOverview(
    create(ui.OverviewUpdateSchema, { change: { case: "providerInstancesChanged", value: true } }),
  );
}

export function coreInstances<A, E>(
  hostContext: GatewayCore,
  use: (store: InstanceStore["Service"]) => Effect.Effect<A, E>,
): Promise<A> {
  return hostContext[coreState].actions.run(InstanceStore.use(use));
}

/** Workers with their instances (Worker.provider_instances). */
export async function coreWorkers(hostContext: GatewayCore): Promise<ui.Worker[]> {
  const [workers, instances, usage] = await Promise.all([
    coreRun(hostContext, (s) => s.listWorkers(hostContext.online, hostContext[coreState].options.userId)),
    coreInstances(hostContext, (s) => s.workerInstances(hostContext[coreState].options.userId)),
    hostContext.usage.read(),
  ]);

  for (const worker of workers) {
    worker.providerInstances = instances.get(worker.id) ?? [];
    const connection = hostContext.link.connections.get(worker.id);

    // A reconnect can expose an older worker while its new ConfigApplied is still in flight.
    if (connection?.isOpen && !connection.hello.capabilities.includes(ANTIGRAVITY_ACP_CAPABILITY)) {
      worker.providers = worker.providers.filter((p) => p.provider !== Provider.ANTIGRAVITY);

      for (const instance of worker.providerInstances)
        if (instance.harness === Provider.ANTIGRAVITY) instance.available = false;
    }

    worker.customImportDirectories =
      worker.owned && !!connection?.isOpen && connection.hello.capabilities.includes(IMPORT_DIRECTORIES_CAPABILITY);

    if (connection?.isOpen) {
      worker.acpAgents = connection.hello.capabilities.includes(ACP_THREADS_CAPABILITY);
      worker.acpSteer = connection.hello.capabilities.includes(ACP_STEER_CAPABILITY);
    }

    if (!worker.owned || !worker.acpAgents) {
      worker.providerInstances = worker.providerInstances.filter((i) => i.harness !== Provider.ACP);
      worker.providers = worker.providers.filter((p) => p.provider !== Provider.ACP);
    }

    const acpIds = new Set(worker.providerInstances.filter((i) => i.harness === Provider.ACP).map((i) => i.id));
    worker.profiles = worker.profiles.filter((p) => !p.providers.includes(Provider.ACP) || acpIds.has(p.id));

    const live = connection?.sandboxConfigReport;

    const sandboxAvailable =
      connection?.isOpen &&
      connection.hello.capabilities.includes(SANDBOX_PROFILES_CAPABILITY) &&
      live?.applied &&
      live.version === worker.configVersion &&
      live.version === worker.appliedVersion;

    if (!sandboxAvailable) for (const profile of worker.profiles) profile.sandboxSupport = undefined;

    for (const instance of worker.providerInstances) {
      instance.usage = instance.enabled ? usage.get(`${worker.id}/${instance.harness}/${instance.id}`) : undefined;
      instance.account = instance.enabled
        ? hostContext.accounts.get(worker.id, instance.harness, instance.id, worker.configVersion)
        : undefined;

      if (instance.status) {
        instance.status.account = instance.account;
        instance.status.usage = instance.usage;
      }
    }

    worker.networkRouteStatus = connection?.networkRouteStatus;
    worker.memoryPressure = connection?.memoryPressure ?? false;
  }

  await hostContext.cli.decorate(workers);
  await hostContext.agentTools.decorate(workers);

  return workers;
}

export interface CoreProvidersMethods extends CoreProxyMethods {
  listProviderInstances(): Promise<ui.ProviderInstance[]>;
  saveProviderInstance(request: ui.SaveProviderInstanceRequest): Promise<ui.ProviderInstance>;
  deleteProviderInstance(request: ui.DeleteProviderInstanceRequest): Promise<void>;
  setInstanceWorkers(request: ui.SetInstanceWorkersRequest): Promise<ui.ProviderInstance>;
  setInstanceWorker(request: ui.SetInstanceWorkerRequest): Promise<ui.ProviderInstance>;
  setInstanceModels(request: ui.SetInstanceModelsRequest): Promise<ui.ProviderInstance>;
  refreshProviders(request: ui.RefreshProvidersRequest): Promise<ui.RefreshProvidersResponse>;
  installCli(request: ui.InstallCliRequest, signal?: AbortSignal): Promise<ui.InstallCliResponse>;
  checkCliUpdates(
    request: ui.CheckCliUpdatesRequest,
    checkAcp?: boolean,
    signal?: AbortSignal,
  ): Promise<ui.CheckCliUpdatesResponse>;
  setWorkerCliUpdateSettings(request: ui.SetWorkerCliUpdateSettingsRequest): Promise<void>;
  startProviderLogin(request: ui.StartProviderLoginRequest): Promise<ui.StartProviderLoginResponse>;
  completeProviderLogin(request: ui.CompleteProviderLoginRequest): Promise<ui.CompleteProviderLoginResponse>;
  logoutProvider(request: ui.LogoutProviderRequest): Promise<ui.LogoutProviderResponse>;
  syncProviderInstances(): Promise<void>;
}

export const coreProvidersMethods: CoreProvidersMethods = {
  ...coreProxyMethods,
  // ------------------------------------------------------------------ provider instances

  /** Every global instance with its state on every worker; no secret values, only whether they are set. */
  async listProviderInstances(this: GatewayCore): Promise<ui.ProviderInstance[]> {
    return this.usage.decorate(
      this.accounts.decorate(await coreInstances(this, (s) => s.list(this[coreState].options.userId))),
    );
  },

  /** New or changed instance: new configuration versions for the workers it runs on, sent to the online ones. */
  async saveProviderInstance(this: GatewayCore, request: ui.SaveProviderInstanceRequest): Promise<ui.ProviderInstance> {
    const { harness, id, changed } = await coreInstances(this, (s) =>
      s.save({ userId: this[coreState].options.userId, request }),
    );

    await coreConfigsChanged(this, changed);

    return coreInstances(this, (s) => s.get(harness, id, this[coreState].options.userId));
  },

  async deleteProviderInstance(this: GatewayCore, request: ui.DeleteProviderInstanceRequest): Promise<void> {
    await coreInstance(this, request.harness, request.id);
    await coreConfigsChanged(
      this,
      await coreInstances(this, (s) => s.remove({ userId: this[coreState].options.userId, request })),
    );
  },

  async setInstanceWorkers(this: GatewayCore, request: ui.SetInstanceWorkersRequest): Promise<ui.ProviderInstance> {
    await coreInstance(this, request.harness, request.id);
    await coreConfigsChanged(
      this,
      await coreInstances(this, (s) => s.setWorkers({ userId: this[coreState].options.userId, request })),
    );

    return coreInstance(this, request.harness, request.id);
  },

  async setInstanceWorker(this: GatewayCore, request: ui.SetInstanceWorkerRequest): Promise<ui.ProviderInstance> {
    await coreInstance(this, request.harness, request.id);
    await coreConfigsChanged(
      this,
      await coreInstances(this, (s) => s.setWorker({ userId: this[coreState].options.userId, request })),
    );

    return coreInstance(this, request.harness, request.id);
  },

  /** Favorites, visibility and custom models: pickers change at once, the workers' configurations do not. */
  async setInstanceModels(this: GatewayCore, request: ui.SetInstanceModelsRequest): Promise<ui.ProviderInstance> {
    await coreInstance(this, request.harness, request.id);
    await coreInstances(this, (s) => s.setModels(this[coreState].options.userId, request));
    await corePublishModels(this, await coreModelCatalogs(this));
    await coreBroadcastWorkers(this);
    coreProvidersChanged(this);

    return coreInstance(this, request.harness, request.id);
  },

  /**
   * Versions, availability and logins checked again on the online workers (ProbeProviders: each answers with a new
   * ConfigApplied for the same version). Workers that are offline or too old are listed as skipped.
   */
  async refreshProviders(this: GatewayCore, request: ui.RefreshProvidersRequest): Promise<ui.RefreshProvidersResponse> {
    if (request.harness || request.id) {
      if (!request.harness || !request.id) throw new InvalidError("choose an instance and harness");
      await coreInstance(this, request.harness, request.id);
    }

    const workers = (await coreWorkers(this)).filter((w) => !request.workerId || w.id === request.workerId);

    if (request.workerId && workers.length === 0) throw new InvalidError("worker not found");
    const skipped: string[] = [];
    await Promise.all(
      workers.map(async (worker) => {
        const connection = this.link.connections.get(worker.id);

        if (!connection?.isOpen) return void skipped.push(`${worker.name}: offline`);

        if (request.accountOnly) {
          if (!(await this.accounts.refresh(connection, worker.configVersion, true, request.harness, request.id)))
            skipped.push(`${worker.name}: account status unavailable`);

          return;
        }

        if (!connection.hello.capabilities.includes("probe_providers"))
          return void skipped.push(`${worker.name}: the worker is too old to check again`);

        const result = await connection
          .sendCommand({ case: "probeProviders", value: {} }, 60_000)
          .catch((cause: unknown) => ({ ok: false, errorMessage: describeError(cause), errorCode: "" }));

        if (!result.ok) skipped.push(`${worker.name}: ${result.errorMessage || result.errorCode}`);
        else if (connection.hello.capabilities.includes("provider_account_status"))
          await this.accounts.refresh(connection, worker.configVersion, true);
      }),
    );

    return create(ui.RefreshProvidersResponseSchema, { instances: await this.listProviderInstances(), skipped });
  },

  /** Installs or updates a provider CLI on the owner's worker(s) (docs/provider-cli.md). */
  installCli(this: GatewayCore, request: ui.InstallCliRequest, signal?: AbortSignal): Promise<ui.InstallCliResponse> {
    return this.cli.install(request, signal);
  },

  /** Latest CLI versions now, and the owner's online workers report their CLIs again. */
  async checkCliUpdates(
    this: GatewayCore,
    request: ui.CheckCliUpdatesRequest,
    checkAcp?: boolean,
    signal?: AbortSignal,
  ): Promise<ui.CheckCliUpdatesResponse> {
    return this.cli.check(request, await coreWorkers(this), checkAcp, signal);
  },

  async setWorkerCliUpdateSettings(this: GatewayCore, request: ui.SetWorkerCliUpdateSettingsRequest): Promise<void> {
    await this.cli.checks.setWorker(request);
    await coreConfigsChanged(this, [request.workerId]);

    const check = () => {
      void this.cli.checks
        .tick(request.workerId)
        .catch(coreBackgroundFailure(this, "Could not refresh CLI tool status"));
    };

    if (!this[coreState].actions.defer(check)) check();
  },

  /** Login of an instance through the harness's API (Codex: ChatGPT device code); the worker finishes it. */
  async startProviderLogin(
    this: GatewayCore,
    request: ui.StartProviderLoginRequest,
  ): Promise<ui.StartProviderLoginResponse> {
    // Signing in replaces the CLI login on that computer: only the worker's own owner may, never on a platform-wide
    // worker other owners also see (listWorkers), and never for a linked computer (not in remote-policy SERVED).
    const { connection, userId } = await providerAuthTarget(this, request);

    // Repeated clicks share one start; the worker also answers a running sign-in with its code.
    const login = await this.accounts.startLogin(
      `${userId}/${request.workerId}/${request.harness}/${request.id}`,
      async () => {
        const result = await connection.sendCommand(
          { case: "startLogin", value: { provider: request.harness, profileId: request.id } },
          60_000,
        );

        if (!result.ok || !result.login)
          throw new InvalidError(result.errorMessage || result.errorCode || "the login did not start");

        return result.login;
      },
    );

    return create(ui.StartProviderLoginResponseSchema, {
      verificationUrl: login.verificationUrl,
      userCode: login.userCode,
      loginId: login.loginId,
      requiresCode: login.requiresCode,
    });
  },

  async completeProviderLogin(
    this: GatewayCore,
    request: ui.CompleteProviderLoginRequest,
  ): Promise<ui.CompleteProviderLoginResponse> {
    const { connection } = await providerAuthTarget(this, request, true);

    if (!/^[\w#.-]{1,4096}$/.test(request.code) || !/^[\w-]{1,64}$/.test(request.loginId))
      throw new InvalidError("Enter the code from the sign-in page.");

    const result = await connection.sendCommand(
      {
        case: "completeLogin",
        value: { provider: request.harness, profileId: request.id, loginId: request.loginId, code: request.code },
      },
      15_000,
    );

    if (!result.ok) throw new InvalidError(result.errorMessage || "This sign-in is no longer waiting. Start it again.");

    return create(ui.CompleteProviderLoginResponseSchema);
  },

  async logoutProvider(this: GatewayCore, request: ui.LogoutProviderRequest): Promise<ui.LogoutProviderResponse> {
    const { connection } = await providerAuthTarget(this, request, true);

    const result = await connection.sendCommand(
      { case: "logoutProvider", value: { provider: request.harness, profileId: request.id } },
      60_000,
    );

    if (!result.ok) throw new InvalidError(result.errorMessage || "The CLI did not sign out. Refresh, then retry.");
    const config = await coreRun(this, (s) => s.workerConfig(request.workerId));
    await this.accounts.refresh(connection, BigInt(config?.version ?? 0), true);

    return create(ui.LogoutProviderResponseSchema);
  },

  /** Writes the effective instances of every worker that is behind (gateway start; after a migration). */
  async syncProviderInstances(this: GatewayCore): Promise<void> {
    await coreConfigsChanged(this, await coreInstances(this, (s) => s.sync(this[coreState].options.userId)));
  },
};
