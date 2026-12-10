import { activeAction, runDatabase } from "../database-runner.ts";
import { isSqlite } from "../store/storage-sql.ts";
import { timestampParam } from "../sql-values.ts";
import { Effect, Predicate } from "effect";
import { SqlClient } from "effect/sql";

import { Invalid } from "../store/errors.ts";
import {
  checkedDraft,
  noteFromRow,
  pageLimit,
  scopeFromKey,
  scopeKey,
  uuid,
  type MemoryDraft,
  type MemoryScope,
  type NoteRow,
  type SaveOptions,
} from "./model.ts";
import { editNote, removeNote, saveNote } from "./mutations.ts";
import { MemoryIndex, MemoryIndexCache } from "./search.ts";

export { MemoryConflict, type MemoryScope, type MemoryDraft, type MemorySource, type MemoryNote } from "./model.ts";

export type MemoryRunner = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>) => Promise<A>;

interface ListOptions {
  scope?: MemoryScope | MemoryScope["kind"] | undefined;
  cursor?: string | undefined;
  limit?: number | undefined;
  projectId?: string | undefined;
  workerId?: string | undefined;
  query?: string | undefined;
}

function decodeCursor(cursor?: string) {
  if (!cursor) return;
  const [time, id, extra] = cursor.split("|");
  const date = new Date(time ?? "");

  if (!id || extra !== undefined || !Number.isFinite(date.getTime()) || time !== date.toISOString())
    throw new Invalid("Invalid memory page cursor.");

  return { date, id: uuid(id) };
}

function scopeVersion(sql: SqlClient.SqlClient, owner: string, keys: string[]) {
  return sql<{
    version: string;
  }>`SELECT coalesce(string_agg(CAST(revision AS text), ',' ORDER BY scope_key), '') AS version
    FROM agent_memory_scopes WHERE owner_user_id=${owner} AND scope_key IN ${sql.in(keys)}`;
}

function snapshot(sql: SqlClient.SqlClient, owner: string, keys: string[], expected?: string) {
  type Row = ({ id: null } | NoteRow) & { version: string };

  return sql<Row>`SELECT clock.version,n.* FROM (${scopeVersion(sql, owner, keys)}) clock
    LEFT JOIN agent_memory_notes n ON n.owner_user_id=${owner} AND n.scope_key IN ${sql.in(keys)}
      AND (CAST(${expected ?? null} AS text) IS NULL OR clock.version=CAST(${expected ?? null} AS text))`.pipe(
    Effect.map((rows) => ({
      // SAFETY: The ungrouped aggregate yields one clock row even with no notes.
      version: rows[0]!.version,
      notes: rows.flatMap((row) => (row.id === null ? [] : [noteFromRow(row)])),
    })),
  );
}

export interface MemoryRuntime {
  readonly runPromise: MemoryRunner;
}

class MemoryStore {
  readonly #indexes = new MemoryIndexCache();

  constructor(readonly runtime: MemoryRuntime) {}

  readonly run: MemoryRunner = (effect) => runDatabase(this.runtime, effect);

  async search(
    owner: string,
    scopes: readonly MemoryScope[],
    queries: readonly string[],
    limit?: number,
    automatic = false,
    run: MemoryRunner = this.run,
  ) {
    const keys = [...new Set(scopes.map(scopeKey))].sort();
    const count = pageLimit(limit, 5, 20);

    if (!keys.length || !queries.some((query) => query.trim())) return [];

    // Uncommitted revisions can roll back and be reused. Keep that snapshot out of the shared index.
    if (activeAction(this.runtime)) {
      const view = await run(SqlClient.SqlClient.use((sql) => snapshot(sql, owner, keys)));

      return new MemoryIndex(view.notes).search(queries, count, automatic);
    }

    const cacheKey = JSON.stringify([owner, keys]);
    const [probe] = await run(SqlClient.SqlClient.use((sql) => scopeVersion(sql, owner, keys)));
    // SAFETY: The ungrouped revision aggregate always yields exactly one row.
    const version = probe!.version;

    const cached = await this.#indexes.get(cacheKey, version, async () => {
      const view = await run(SqlClient.SqlClient.use((sql) => snapshot(sql, owner, keys, version)));

      return view.version === version ? view.notes : undefined;
    });

    // If a mutation raced the probe, take a fresh snapshot in this reader's transaction.
    const index =
      cached ?? new MemoryIndex((await run(SqlClient.SqlClient.use((sql) => snapshot(sql, owner, keys)))).notes);

    return index.search(queries, count, automatic);
  }

  async pinned(owner: string, scopes: readonly MemoryScope[], limit?: number) {
    if (!scopes.length) return [];
    const keys = scopes.map(scopeKey);
    const count = pageLimit(limit, 5, 20);

    const rows = await this.run(
      SqlClient.SqlClient.use(
        (sql) => sql<NoteRow>`
      SELECT * FROM agent_memory_notes WHERE owner_user_id=${owner} AND pinned AND scope_key IN ${sql.in(keys)}
      ORDER BY updated_at DESC,id DESC LIMIT ${count}`,
      ),
    );

    return rows.map(noteFromRow);
  }

  async list(owner: string, options: ListOptions = {}) {
    const cursor = decodeCursor(options.cursor);
    const limit = pageLimit(options.limit, 30, 100);
    const { scope } = options;
    const projectId = options.projectId ? uuid(options.projectId) : null;
    const workerId = options.workerId ? uuid(options.workerId) : null;
    const text = options.query?.trim() ?? "";

    if (text.length > 200 || text.includes("\0")) throw new Invalid("Use up to 200 characters to search notes.");

    const rows = await this.run(
      SqlClient.SqlClient.use((sql) => {
        const filter = Predicate.isString(scope)
          ? sql`AND scope_key LIKE ${`${scope}:%`}`
          : scope
            ? sql`AND scope_key=${scopeKey(scope)}`
            : sql``;

        const page = cursor ? sql`AND (updated_at,id)<(${timestampParam(sql, cursor.date)},${cursor.id})` : sql``;

        const placement =
          projectId || workerId
            ? sql`AND EXISTS (SELECT 1 FROM agent_memory_scopes s
                WHERE s.owner_user_id=n.owner_user_id AND s.scope_key=n.scope_key
                  AND (CAST(${projectId} AS text) IS NULL OR s.project_id=${projectId})
                  AND (CAST(${workerId} AS text) IS NULL OR s.worker_id=${workerId}))`
            : sql``;

        const match = text
          ? isSqlite(sql)
            ? sql`AND (instr(canopy_lower(title),canopy_lower(${text}))>0 OR instr(canopy_lower(body),canopy_lower(${text}))>0
                OR EXISTS (SELECT 1 FROM json_each(aliases) a WHERE instr(canopy_lower(a.value),canopy_lower(${text}))>0))`
            : sql`AND (strpos(lower(title), lower(${text})) > 0 OR strpos(lower(body), lower(${text})) > 0
              OR EXISTS (SELECT 1 FROM unnest(aliases) AS a(alias) WHERE strpos(lower(a.alias), lower(${text})) > 0))`
          : sql``;

        return sql<NoteRow>`SELECT n.* FROM agent_memory_notes n WHERE owner_user_id=${owner}
        ${filter} ${placement} ${match} ${page}
        ORDER BY updated_at DESC,id DESC LIMIT ${limit + 1}`;
      }),
    );

    const notes = rows.slice(0, limit).map(noteFromRow);
    const last = notes.at(-1);

    return { notes, nextCursor: rows.length > limit && last ? `${last.updatedAt.toISOString()}|${last.id}` : "" };
  }

  async filterScopes(owner: string) {
    const rows = await this.run(
      SqlClient.SqlClient.use(
        (sql) => sql<{ scope_key: string }>`SELECT s.scope_key FROM agent_memory_scopes s
          WHERE s.owner_user_id=${owner} AND s.project_id IS NOT NULL
            AND EXISTS (SELECT 1 FROM agent_memory_notes n WHERE n.owner_user_id=s.owner_user_id AND n.scope_key=s.scope_key)`,
      ),
    );

    return rows.map(({ scope_key }) => scopeFromKey(scope_key));
  }

  async save(
    owner: string,
    scope: MemoryScope,
    draft: MemoryDraft,
    options: SaveOptions = {},
    run: MemoryRunner = this.run,
  ) {
    return run(SqlClient.SqlClient.use((sql) => saveNote(sql, owner, scope, draft, options)));
  }

  async edit(owner: string, id: string, draft: MemoryDraft, expectedRevision: number) {
    const validated = checkedDraft(draft);

    return this.run(SqlClient.SqlClient.use((sql) => editNote(sql, owner, id, validated, expectedRevision)));
  }

  async remove(owner: string, id: string, expectedRevision: number) {
    await this.run(SqlClient.SqlClient.use((sql) => removeNote(sql, owner, id, expectedRevision)));
  }
}

const stores = new WeakMap<MemoryRuntime, MemoryStore>();

export function memoryFor(runtime: MemoryRuntime) {
  let store = stores.get(runtime);

  if (!store) {
    store = new MemoryStore(runtime);
    stores.set(runtime, store);
  }

  return store;
}
