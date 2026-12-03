import { backgroundFailure } from "../background-failure.ts";
import { runDatabase } from "../database-runner.ts";
import { rowLock } from "../store/storage-sql.ts";
import { configRows } from "./record-query.ts";
import { lockModuleChanges } from "../store/module-access.ts";
import { type JsonValue } from "@bufbuild/protobuf";
import { computerLink as link } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { ComputerStore } from "../computers/store.ts";
import type { SharedHost } from "./host.ts";
import { clockParts, compareClock, nextClock } from "./clock.ts";
import { configLock, emptyRecord, maxClock, saveRecord } from "./persistence.ts";
import { recordProviders } from "./provider-records.ts";
import { recoverProviderInstances } from "./provider-apply.ts";
import { seedProjectRoles } from "./project-role-records.ts";
import { applyWaitingRoles } from "./project-role-apply.ts";
import { recoverAliasedRoles } from "./project-rekey.ts";
import { recordProjects } from "./project-records.ts";
import { recordEnvironment } from "./environment-records.ts";
import { recordConnectors } from "./connector-records.ts";
import { applyWaitingEnvironment } from "./environment-sync.ts";
import { missingBlobs } from "./environment-blobs.ts";
import { skillDigest } from "@canopy/domain/skill-artifact";
import { applyRecord, readBatch, receiveItem, syncWorkers, type ReceiveResult } from "./receive.ts";
import { instanceIds } from "./aliases.ts";
import { mapSettingsInstances, settingsValues } from "./settings.ts";
import { readConfigSettings } from "./settings-apply.ts";
import { recordWorkers } from "./worker-records.ts";
import { editedField } from "./intent.ts";
import { publishAgentDefaults } from "./agent-defaults.ts";
import { queryFamily, queryRpc } from "../diagnostics/query-context.ts";

export class ConfigSync {
  readonly ahead = new Map<string, number>();
  readonly syncing = new Map<string, boolean>();
  /** Library content from a linked computer by hash (GetConfigBlob); set by the link runtime. */
  fetchBlob?: (peer: string, hash: string) => Promise<Uint8Array>;

  constructor(
    readonly store: ComputerStore,
    readonly host: SharedHost,
    readonly self: () => string,
  ) {}

  /** Seed existing shared configuration using the domain rows' original timestamps. */
  async start() {
    const { store, self } = this;

    const workers = await runDatabase(
      store.runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const clock = yield* configLock(sql, store.owner);
        const settings = (yield* readConfigSettings(sql, store.owner))[0];
        const user = (yield* sql<{ created_at: Date }>`SELECT created_at FROM users WHERE id=${store.owner}`)[0]!;

        const row =
          (yield* configRows(
            sql,
            sql`config_items
        WHERE owner_user_id=${store.owner} AND kind='settings' AND global_id='account'`,
          ))[0] ?? emptyRecord("settings", "account");

        const hlc = `${new Date(settings?.updated_at ?? user.created_at).getTime()}.0.${self()}`;
        let changed = false;

        const peers = yield* sql<{
          node_id: string;
        }>`SELECT node_id FROM computer_peers WHERE owner_user_id=${store.owner}`;

        const ids = yield* instanceIds(sql, store.owner);

        const values = settingsValues(
          settings?.settings ?? {},
          self(),
          peers.map((p) => p.node_id),
        );

        const shared = publishAgentDefaults(mapSettingsInstances(values, ids.toGlobal), row.fields);

        for (const [name, value] of Object.entries(shared)) {
          if (row.deleted.value === true) break;

          if (row.fields[name]) continue;
          const field = { value, hlc, prev: "" };
          row.fields[name] = { ...field, edited: editedField(row, name, field) };
          changed = true;
        }

        const fieldClock = maxClock(clock.hlc, row.fields);
        const observed = compareClock(row.deleted.hlc, fieldClock) > 0 ? row.deleted.hlc : fieldClock;

        if (changed) yield* saveRecord(sql, store.owner, row, observed);
        else yield* sql`UPDATE config_clock SET hlc=${observed} WHERE owner_user_id=${store.owner}`;
        const recover = yield* recoverProviderInstances(sql, store.owner);
        const changedWorkers = recover ? yield* syncWorkers(sql, store.owner, store.key) : [];

        if (!recover) yield* recordProviders(sql);
        yield* recordProjects(sql);
        yield* recoverAliasedRoles(sql, store.owner);
        yield* applyWaitingRoles(sql, store.owner, store.key, true);
        yield* seedProjectRoles(sql, store.owner, store.key);
        yield* recordConnectors(sql, store.key);
        yield* recordEnvironment(sql);
        yield* recordWorkers(sql, store.owner, self());

        return changedWorkers;
      }).pipe(
        (fx) => Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(fx)),
        queryFamily("config.sync"),
        queryRpc,
      ),
    );

    if (workers.length) await this.host.providersChanged?.(workers);
  }

  /** Batch and cursor commit together; a crash before commit safely replays the batch. */
  async receive(peer: string, update: link.ConfigUpdate, allowed: () => boolean) {
    if (!allowed()) throw new ConnectError("Configuration sharing is off", Code.FailedPrecondition);

    if (update.items.length > 100 || update.checkpoint.length > 100)
      throw new ConnectError("Invalid configuration batch", Code.InvalidArgument);
    const incoming = readBatch(update.items);
    const { store, self, host } = this;

    const result = await runDatabase(
      store.runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return yield* sql.withTransaction(
          Effect.gen(function* () {
            if (incoming.some(({ row }) => row.kind === "settings")) yield* lockModuleChanges(sql, store.owner);
            const clock = yield* configLock(sql, store.owner);

            const consent = (yield* sql`SELECT node_id FROM computer_peers WHERE owner_user_id=${store.owner}
          AND node_id=${peer} AND via_node_id IS NULL AND share_config AND peer_share_config ${rowLock(sql, sql`FOR SHARE`)}`)[0];

            if (!consent || !allowed())
              return yield* Effect.fail(new ConnectError("Configuration sharing is off", Code.FailedPrecondition));
            const context = { sql, owner: store.owner, key: store.key, self: self(), peer, host };

            const outcome: ReceiveResult = {
              last: clock.hlc,
              settings: false,
              moduleChanges: [],
              cli: false,
              providers: false,
            };

            for (const item of incoming) yield* receiveItem(context, item, outcome);

            if (outcome.projects) {
              yield* applyWaitingRoles(sql, store.owner, store.key);

              const waiting = yield* configRows(
                sql,
                sql`config_items WHERE owner_user_id=${store.owner}
                AND kind IN ('project_settings','worktree_policy') AND schema_version=1`,
              );

              for (const row of waiting) {
                const before = `${row.local_id}:${row.unsupported}`;
                yield* applyRecord(context, row, outcome);

                if (`${row.local_id}:${row.unsupported}` !== before)
                  yield* saveRecord(sql, store.owner, row, outcome.last);
              }
            }

            if (outcome.environment)
              outcome.environment = (yield* applyWaitingEnvironment(sql, store.owner)) || outcome.environment;
            const workers = outcome.providers ? yield* syncWorkers(sql, store.owner, store.key) : [];
            yield* sql`UPDATE config_clock SET hlc=${outcome.last} WHERE owner_user_id=${store.owner}`;

            if (update.checkpoint)
              yield* sql`INSERT INTO config_peer_cursors(owner_user_id,node_id,cursor)
          VALUES(${store.owner},${peer},${update.checkpoint}) ON CONFLICT(owner_user_id,node_id) DO UPDATE SET cursor=excluded.cursor`;

            return { ...outcome, workers };
          }),
        );
      }).pipe(queryFamily("config.sync"), queryRpc),
    );

    const ahead = clockParts(result.last).wall - Date.now();

    if (ahead > 300_000) this.ahead.set(peer, Math.ceil(ahead / 60_000));
    else this.ahead.delete(peer);

    if (result.settings) await host.settingsChanged?.(result.cli, result.moduleChanges);

    if (result.providers) await host.providersChanged?.(result.workers);

    if (result.projects || result.roles) await host.projectsChanged?.();

    if (result.connectors) await host.connectorsChanged?.();

    if (result.workerRecords) host.workerRecordsChanged?.();

    if ((await this.fetchMissing(peer)) || result.environment) await host.environmentChanged?.();
  }

  /**
   * Library content named by records and missing here, from the computer that sent them: one item at a time,
   * checked against its hash, applied in its own transaction. Missing content is asked for again after later batches.
   */
  async fetchMissing(peer: string) {
    const { store, fetchBlob } = this;

    if (!fetchBlob) return false;

    const missing = await runDatabase(
      store.runtime,
      Effect.flatMap(SqlClient.SqlClient, (sql) => missingBlobs(sql, store.owner)).pipe(
        queryFamily("config.sync"),
        queryRpc,
      ),
    );

    let changed = false;

    for (const hash of missing.slice(0, 64)) {
      const content = await fetchBlob(peer, hash).catch(
        backgroundFailure("Could not fetch a missing configuration blob"),
      );

      if (!content || skillDigest(content) !== hash) continue;
      const blobs = new Map([[hash, content]]);

      changed =
        (await runDatabase(
          store.runtime,
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;

            return yield* sql.withTransaction(
              Effect.andThen(configLock(sql, store.owner), applyWaitingEnvironment(sql, store.owner, blobs)),
            );
          }).pipe(queryFamily("config.sync"), queryRpc),
        )) || changed;
    }

    return changed;
  }

  /** This computer's worker records after a local change; true when any of them changed. */
  async publishWorkers() {
    const { store, self } = this;

    return runDatabase(
      store.runtime,
      Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(recordWorkers(sql, store.owner, self()))).pipe(
        queryFamily("config.sync"),
        queryRpc,
      ),
    );
  }

  async publishComputer(name: string, neighbors: string[]) {
    const { store, self } = this;
    await runDatabase(
      store.runtime,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql.withTransaction(
          Effect.gen(function* () {
            const clock = yield* configLock(sql, store.owner);

            const current = (yield* configRows(
              sql,
              sql`config_items
          WHERE owner_user_id=${store.owner} AND kind='computer' AND global_id=${self()}`,
            ))[0];

            const row = current ?? emptyRecord("computer", self(), self());
            const values = { name, neighbors: [...neighbors].sort() } satisfies Record<string, JsonValue>;
            let last = clock.hlc;
            let changed = false;

            for (const [key, value] of Object.entries(values)) {
              if (JSON.stringify(row.fields[key]?.value) === JSON.stringify(value)) continue;
              last = nextClock(last, self());
              row.fields[key] = { value, hlc: last, prev: row.fields[key]?.hlc ?? "" };
              changed = true;
            }

            if (changed) yield* saveRecord(sql, store.owner, row, last);
          }),
        );
      }).pipe(queryFamily("config.sync"), queryRpc),
    );
  }
}
