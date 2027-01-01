import { resolveConnection, workerConnection } from "./connection.ts";
import { BoatBase, withBaseLock } from "./drivers/boat-base.ts";
import { boatAutoImage, dockerEndpoint } from "@canopy/domain/pool-editor";
import { dockerWorkers, validateDockerHost } from "./docker-host.ts";
import { create, fromJsonString, toJsonString } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { InvalidError } from "../errors.ts";
import { GatewayStore } from "../store/store.ts";
import { isSqlite, uuidSet } from "../store/storage-sql.ts";
import { poolWorkerConfig } from "../store/worker-pool-config.ts";
import { automationBots, permitsActor, withGrant, type TaskActor } from "./automation.ts";
import { availableAdapters, configurationInput, requireAdapter } from "./configuration-input.ts";
import { checkProfile, spent } from "./dispatch.ts";
import type { PoolTemplate, ManagedAccess } from "./driver.ts";
import { asLease, PoolStore, templateHash } from "./store.ts";

type RecordRow = { pool_id: string; config: string; revision: string; policy: string; template_hash: string };

export type Definition = { template: PoolTemplate; access?: ManagedAccess; revision: string };

const changed = () => new InvalidError("The pool changed. Reopen it and try again.");

function publicPool(t: PoolTemplate, infrastructure = t.driver) {
  const { id, name, driver, image, cpus, memoryMb, size, ttlMinutes, provider, profileId, hourlyUsd, projectIds } = t;

  return create(ui.WorkerPoolSchema, {
    id,
    name,
    driver,
    dockerHost: driver === "docker" ? "gateway" : "",
    image,
    cpus,
    memoryMb,
    size,
    ttlMinutes,
    provider,
    profileId,
    hourlyUsd,
    projectIds,
    runSetup: t.runSetup ?? false,
    allowAutomation: t.allowAutomation ?? false,
    managed: Boolean(t.generation),
    infrastructure,
  });
}

function publicConfig(row: RecordRow) {
  const config = fromJsonString(ui.PoolConfigurationSchema, row.config);

  if (!config.pool || config.pool.id !== row.pool_id) throw changed();
  const pool = config.pool;

  if (pool.driver === "docker") {
    pool.dockerHost = config.settings["dockerHost"] ?? "gateway";
    pool.dockerTarget = dockerEndpoint(config.settings);
  }

  pool.connectionIncomplete = !pool.profileId || !config.gatewayUrl;
  pool.revision = row.revision;
  pool.policy = fromJsonString(ui.WorkerPoolPolicySchema, row.policy);
  pool.policy.revision = row.revision;
  config.credentials = {};

  return { config, pool };
}

function profiles(store: PoolStore) {
  return store.actions.run(
    SqlClient.SqlClient.use((sql) =>
      Effect.gen(function* () {
        const candidates = yield* sql<{ harness: string; id: string; label: string }>`
      SELECT harness,id,label FROM provider_instances
      WHERE created_by=${store.owner} AND kind='endpoint' AND id<>'native' AND harness IN ('codex','claude')
      ORDER BY harness,label,id`;

        const entries: ui.PoolProfile[] = [];

        for (const { harness, id, label } of candidates) {
          const config = yield* poolWorkerConfig(sql, store.owner, harness + "/" + id);

          if (config.profiles.length)
            entries.push(create(ui.PoolProfileSchema, { provider: harness, profileId: id, label }));
        }

        return entries;
      }),
    ),
  );
}

export class PoolCatalog {
  constructor(
    readonly store: PoolStore,
    readonly files: readonly PoolTemplate[],
  ) {}

  private rows(id?: string) {
    const { actions, owner } = this.store;

    return actions.run(
      SqlClient.SqlClient.use((sql) =>
        isSqlite(sql)
          ? sql<RecordRow>`
      SELECT c.pool_id,c.config,c.revision,p.policy,p.template_hash FROM worker_pool_configurations c
      JOIN worker_pool_policies p ON p.pool_id=c.pool_id AND p.owner_user_id=c.owner_user_id
      WHERE c.owner_user_id=${owner} ${id === undefined ? sql`` : sql`AND c.pool_id=${id}`}
      ORDER BY c.pool_id`
          : Effect.succeed([]),
      ),
    );
  }

  private async existing(id: string, revision: string) {
    const [row] = await this.rows(id);

    if (!row || row.revision !== revision) throw changed();

    return row;
  }

  async get(reference: ui.PoolReference) {
    const row = await this.existing(reference.poolId, reference.revision);
    const { config } = publicConfig(row);
    config.revision = row.revision;

    return config;
  }

  private async managed(row: RecordRow) {
    const { owner, actions } = this.store;
    const { config } = publicConfig(row);

    const credentials = await actions.run(
      GatewayStore.use((s) => s.readPoolCredentials(owner, row.pool_id, row.config)),
    );

    if (!credentials) throw changed();

    config.credentials = credentials;

    // Older pools bind their cleanup and credential handoff to an operator program.
    for (const legacy of [false, true]) {
      const { template, access } = configurationInput(config, undefined, legacy);
      template.generation = config.revision;

      if (templateHash(template) === row.template_hash) return { template, access, revision: row.revision };

      if (!access.builtin || config.connectionMode === "tunnel") break;
    }

    if (config.pool?.driver === "external")
      throw new InvalidError("The pool adapter changed. Restore the original adapter on the gateway.");
    throw changed();
  }

  async resolve(id: string): Promise<Definition> {
    const [row] = await this.rows(id);

    if (!row) {
      const template = this.files.find((t) => t.id === id);

      if (!template) throw new InvalidError("This worker pool isn’t configured on this gateway.");

      return { template, revision: "" };
    }

    return this.managed(row);
  }

  async automationPools(actor?: TaskActor) {
    const rows = await this.rows();
    const managed = rows.map((row) => publicConfig(row).pool);

    for (const t of this.files) {
      if (!t.allowAutomation || managed.some((p) => p.id === t.id)) continue;
      const pool = publicPool(t);
      pool.policy = await this.store.policy(t);
      managed.push(pool);
    }

    return managed.filter(
      (p) => p.allowAutomation && p.policy?.enabled && (!actor || permitsActor(p.policy.automation, actor)),
    );
  }

  async list() {
    const { store } = this;

    const [active, recent, costs, rows, choices, bots, hosts, connectionDefaults] = await Promise.all([
      store.active(),
      store.recent(),
      store.costs(),
      this.rows(),
      profiles(store),
      automationBots(store),
      dockerWorkers(store),
      workerConnection(store),
    ]);

    const totals = new Map(costs.map((row) => [row.id, Number(row.total)]));
    const hashes = new Map(rows.map((row) => [row.pool_id, row.template_hash]));
    const pools = rows.map((row) => publicConfig(row).pool);

    for (const t of this.files) {
      // A file added later cannot shadow the credentials or cleanup handle of a saved pool.
      if (hashes.has(t.id)) continue;
      hashes.set(t.id, templateHash(t));
      const pool = publicPool(t);
      pool.policy = await store.policy(t);
      pools.push(pool);
    }

    for (const pool of pools) pool.spentUsd = spent(costs, pool.id);

    // A previous image's successful test must not certify a newly saved pool, even after ID reuse.
    const history = recent.filter((row) => !row.trial_request_id || hashes.get(row.pool_id) === row.template_hash);

    const leases = [...active, ...history].map((row) => {
      const lease = asLease(row, totals.get(row.id));

      if (!["deleted", "failed", "missing"].includes(row.state) && hashes.get(row.pool_id) !== row.template_hash)
        lease.error = "Restore the original pool template to manage this environment.";

      return lease;
    });

    return create(ui.WorkerPoolsSnapshotSchema, {
      pools,
      leases,
      profiles: choices,
      connectionDefaults,
      automationBots: [...bots],
      automationSupported: true,
      dockerHostsSupported: true,
      dockerWorkers: hosts,
      dockerRemoteUnavailable: process.platform === "win32",
      adapters: [...availableAdapters(), "boat-fork", "pool-tailscale"],
    });
  }

  private async idle(id: string) {
    if ((await this.store.active()).some((r) => r.pool_id === id))
      throw new InvalidError(
        "Finish or cancel all requests and remove stopped and standby workers before changing the pool.",
      );
  }

  async validate(input: ui.PoolConfiguration, saving = false) {
    const { store } = this;
    const id = input.pool?.id ?? "";
    const prior = input.revision ? await this.existing(id, input.revision) : undefined;

    if (prior && !input.connectionMode && publicConfig(prior).config.connectionMode === "tailscale")
      throw new InvalidError("Update Canopy before changing a pool that uses Tailscale.");
    const stored = prior ? (await this.managed(prior)).access : undefined;

    if (stored && stored.infrastructure !== input.infrastructure)
      throw new InvalidError("Create a new pool to change the infrastructure.");

    const resolved = await resolveConnection(store, input);

    const { template, access } = configurationInput(resolved, stored, !!stored && !stored.builtin);

    if (!stored && (this.files.some((t) => t.id === id) || (await this.rows(id)).length))
      throw new InvalidError("This pool ID is already in use. Choose another ID.");

    requireAdapter(access);
    await validateDockerHost(store, access);

    if (template.projectIds.length) {
      const projects = await store.actions.run(
        SqlClient.SqlClient.use(
          (sql) => sql`
        SELECT id FROM projects WHERE owner_user_id=${store.owner} AND kind='project' AND archived_at IS NULL
        AND id IN (${uuidSet(sql, template.projectIds)})`,
        ),
      );

      if (projects.length !== template.projectIds.length)
        throw new InvalidError("Choose active projects on this gateway.");
    }

    await checkProfile(store, template, saving && !input.pool?.policy?.enabled);

    return { template, access };
  }

  private async retiring<T>(id: string, revision: string, change: () => Promise<T>, input?: ui.PoolConfiguration) {
    if (!revision) return change();

    const { pool } = publicConfig(await this.existing(id, revision));

    if (pool.driver !== "boat" || pool.image !== boatAutoImage) return change();

    return withBaseLock(this.store, id, async () => {
      await this.idle(id);
      const { template, access, revision: current } = await this.resolve(id);

      if (!access || current !== revision) throw changed();
      const base = new BoatBase(this.store, template, access.credentials["apiKey"]!);
      const row = await base.current();

      if (row) {
        // Validate the entire edit before a remote deletion. Validate again inside the
        // write transaction because grants or the revision may change during cleanup.
        if (input) await this.replacement(input);

        try {
          await base.retire(row, input?.credentials["apiKey"]);
        } catch {
          throw new InvalidError(
            "Canopy couldn’t remove the Boat base. Check the original API key and deletion permissions, then retry.",
          );
        }
      }

      return change();
    });
  }

  private async replacement(input: ui.PoolConfiguration) {
    const { template, access } = await this.validate(input, true);
    const policy = input.pool?.policy;

    if (!policy) throw new InvalidError("Choose limits for the pool.");
    this.store.validatePolicy(template, policy);

    const prior = input.revision
      ? publicConfig(await this.existing(template.id, input.revision)).pool.policy
      : undefined;

    const revision = Bun.randomUUIDv7();
    template.generation = revision;
    const grant = await withGrant(this.store, template, { ...policy, revision }, prior, true);

    return { template, access, revision, grant };
  }

  save(input: ui.PoolConfiguration) {
    return this.retiring(input.pool?.id ?? "", input.revision, () => this.write(input), input);
  }

  private write(input: ui.PoolConfiguration) {
    const { store } = this;

    return store.actions.transaction(async () => {
      const { template, access, revision, grant } = await this.replacement(input);
      await this.idle(template.id);

      if (!input.revision && (await this.rows()).length + this.files.length >= 64)
        throw new InvalidError("This gateway already has 64 worker pools.");

      const record = create(ui.PoolConfigurationSchema, {
        pool: publicPool(template, access.infrastructure),
        revision,
        infrastructure: access.infrastructure,
        settings: access.settings,
        storedCredentials: Object.keys(access.credentials).sort(),
        connectionMode:
          input.connectionMode === "tunnel"
            ? "tunnel"
            : template.tailscale
              ? "tailscale"
              : input.connectionMode
                ? "direct"
                : "",
        gatewayUrl: template.gatewayUrl,
        fingerprint: template.fingerprint,
      });

      const config = toJsonString(ui.PoolConfigurationSchema, record);

      await store.save(template, grant);
      await store.actions.run(
        GatewayStore.use((s) =>
          s.writePoolConfiguration(store.owner, template.id, revision, config, access.credentials),
        ),
      );
    });
  }

  async updatePolicy(definition: Definition, policy: ui.WorkerPoolPolicy) {
    const { store } = this;

    if (policy.revision !== definition.revision) throw changed();
    const revision = definition.revision ? Bun.randomUUIDv7() : "";

    if (revision)
      await store.actions.run(
        SqlClient.SqlClient.use(
          (sql) => sql`
      UPDATE worker_pool_configurations SET revision=${revision} WHERE owner_user_id=${store.owner} AND pool_id=${policy.poolId}`,
        ),
      );
    const prior = await store.policy(definition.template);
    await store.save(
      definition.template,
      await withGrant(store, definition.template, { ...policy, revision }, prior, false),
    );
  }

  remove(ref: ui.PoolReference) {
    return this.retiring(ref.poolId, ref.revision, () => this.erase(ref));
  }

  private erase(ref: ui.PoolReference) {
    const { store } = this;

    return store.actions.transaction(async () => {
      await this.existing(ref.poolId, ref.revision);
      await this.idle(ref.poolId);
      await store.actions.run(
        SqlClient.SqlClient.use(
          (sql) => sql`
        DELETE FROM worker_pool_configurations WHERE owner_user_id=${store.owner} AND pool_id=${ref.poolId}`,
        ),
      );
      await store.actions.run(
        SqlClient.SqlClient.use(
          (sql) => sql`
        DELETE FROM worker_pool_policies WHERE owner_user_id=${store.owner} AND pool_id=${ref.poolId}`,
        ),
      );
    });
  }
}
