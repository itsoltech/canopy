import { withSqliteReadOffload } from "@canopy/db/sqlite-client";
import { runDatabase } from "../database-runner.ts";
import { isSqlite } from "../store/storage-sql.ts";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { StorageSampler, type StorageRoot } from "@canopy/logs/storage";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { isAbsolute, posix, win32 } from "node:path";
import type { DiagnosticsDatabaseRuntime } from "./ports.ts";

export interface GatewayStorageOptions {
  readonly roots: () => readonly StorageRoot[];
  readonly exclusions?: readonly string[];
  readonly component?: "gateway" | "desktop";
  readonly skip?: (path: string) => boolean;
}

/** Current file sizes have their own cache; performance windows never average or sum them. */
export class GatewayStorage {
  readonly #sampler: StorageSampler | undefined;
  #excluded: readonly string[] = [];
  #value = create(ui.DiagnosticsStorageSchema, { status: "unavailable", component: "gateway" });
  #refresh: Promise<void> | undefined;
  #at = -Infinity;
  #closed = false;

  constructor(
    readonly runtime: DiagnosticsDatabaseRuntime,
    readonly owner: string,
    readonly options?: GatewayStorageOptions,
  ) {
    if (!options) return;
    this.#value = create(ui.DiagnosticsStorageSchema, {
      status: "measuring",
      component: options.component ?? "gateway",
    });
    this.#sampler = new StorageSampler({
      roots: options.roots,
      exclusions: () => [...(options.exclusions ?? []), ...this.#excluded],
      ...(options.skip && { skip: options.skip }),
    });
  }

  snapshot() {
    if (!this.#closed && this.#sampler && !this.#refresh && performance.now() - this.#at >= 60_000) {
      this.#at = performance.now();
      this.#refresh = this.#sample().finally(() => {
        this.#refresh = undefined;
      });
    }

    return create(ui.DiagnosticsStorageSchema, {
      ...this.#value,
      sampleAgeMs: this.#value.sampledAtMs ? Math.max(0, Date.now() - Number(this.#value.sampledAtMs)) : 0,
    });
  }

  async #sample() {
    try {
      const owner = this.owner;
      const desktop = this.options?.component === "desktop";

      const metadata = await runDatabase(
        this.runtime,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          const sqlite = isSqlite(sql);

          const paths = sql<{ path: string }>`SELECT path FROM (
            SELECT w.root_path AS path FROM project_workspaces w JOIN projects p ON p.id=w.project_id
            WHERE p.owner_user_id=${owner}
            UNION SELECT cwd AS path FROM threads WHERE owner_user_id=${owner} AND cwd IS NOT NULL
            UNION SELECT path FROM worktrees WHERE owner_user_id=${owner}
          ) paths LIMIT 4097`;

          // SQLite sizes come from the database, WAL and SHM files in the sampler's roots.
          if (sqlite) return { sqlite, database: undefined, paths: yield* paths.pipe(withSqliteReadOffload(1_000)) };

          return yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`SET LOCAL statement_timeout='1000ms'`;
              yield* sql`SET LOCAL lock_timeout='100ms'`;

              const database = desktop
                ? []
                : yield* sql<{ bytes: string }>`SELECT pg_database_size(current_database())::text AS bytes`;

              return { sqlite, database: database[0]?.bytes, paths: yield* paths };
            }),
          );
        }).pipe(Effect.timeout("3 seconds")),
      );

      // An incomplete exclusion list must never turn project files into Canopy runtime data.
      if (metadata.paths.length > 4096) throw new Error("Storage exclusion limit");

      if (
        metadata.paths.some(
          (row) => !isAbsolute(row.path) && !posix.isAbsolute(row.path) && !win32.isAbsolute(row.path),
        )
      )
        throw new Error("Storage exclusion path");
      // Metadata also includes workspaces on workers running a different operating system.
      this.#excluded = metadata.paths.map((row) => row.path).filter(isAbsolute);
      const files = await this.#sampler!.refresh();
      const bytes = metadata.database && /^\d+$/.test(metadata.database) ? BigInt(metadata.database) : undefined;

      if (!desktop && !metadata.sqlite && (bytes === undefined || bytes > BigInt(Number.MAX_SAFE_INTEGER)))
        throw new Error("Storage size unavailable");

      if (!this.#closed)
        this.#value = create(ui.DiagnosticsStorageSchema, {
          status: !desktop && files.status === "unavailable" ? "partial" : files.status,
          component: this.options?.component ?? "gateway",
          sampledAtMs: BigInt(files.sampledAtMs),
          categories: [
            ...files.categories,
            ...(!desktop && bytes !== undefined ? [{ category: "database", bytes }] : []),
          ],
        });
    } catch {
      if (!this.#closed)
        this.#value = create(ui.DiagnosticsStorageSchema, {
          ...this.#value,
          status: this.#value.sampledAtMs > 0n ? "partial" : "unavailable",
        });
    }
  }

  close() {
    this.#closed = true;
    this.#sampler?.close();
  }
}
