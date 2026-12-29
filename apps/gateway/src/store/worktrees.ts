import { worktreeRows } from "./worktree-record.ts";
import { jsonRows } from "../sql-values.ts";
import { isSqlite, databaseNow, uuidSet } from "./storage-sql.ts";
import { ownerModule } from "./module-access.ts";
import type { JsonValue } from "@bufbuild/protobuf";
import { Effect } from "effect";
import type { SqlClient, SqlError } from "effect/sql";
import { Invalid, NotFound, one, type Fx } from "./errors.ts";
import type { ConfigJournal } from "./hooks.ts";

/**
 * Git worktrees (docs/worktrees.md): the owner's settings in four scopes and the worktrees threads work in.
 * Merging the scopes and the settings' shape belong to worktrees/settings.ts; this stores them.
 */

/** The scope's version moved on since the client read it: it reloads and applies its change again. */
export class WorktreeSettingsConflict extends Error {
  override readonly name = "WorktreeSettingsConflict";
}

type FxConflict<A> = Effect.Effect<A, SqlError.SqlError | Invalid | WorktreeSettingsConflict>;

export interface WorktreeScopeRow {
  project_id: string | null;
  worker_id: string | null;
  /** Protobuf JSON of ui.WorktreeSettings: only the fields the scope overrides. */
  settings: JsonValue;
  version: bigint | number;
}

export interface WorktreeRow {
  external: boolean;
  id: string;
  owner_user_id: string;
  project_id: string;
  workspace_id: string;
  worker_id: string;
  repo_root: string;
  path: string;
  branch: string;
  base_ref: string;
  base_commit: string;
  created_at: Date;
  last_used_at: Date;
  removed_at: Date | null;
  location: string;
  /** Detached HEAD: the short commit the worker reported (`branch` keeps the last branch); empty = on `branch`. */
  detached_commit: string;
  /** provisional | generated | kept | fixed (migration 0087, docs/worktrees.md "Nazwy gałęzi"). */
  branch_source: string;
  /** Generations claimed for a provisional name. */
  branch_attempts: number;
  /** The name the worktree was created with when it was provisional. */
  provisional_branch: string;
}

export interface WorktreeStore {
  /** The rows of every scope that applies to a project on a worker (NULL = all), broadest first. */
  worktreeScopes(
    ownerUserId: string,
    projectId: string | null,
    workerId: string | null,
  ): Fx<readonly WorktreeScopeRow[]>;
  /** Replaces a scope's overrides; `expectedVersion` 0 = the scope does not exist yet. Returns the new version. */
  saveWorktreeScope(input: {
    ownerUserId: string;
    projectId: string | null;
    workerId: string | null;
    settings: JsonValue;
    expectedVersion: bigint;
  }): FxConflict<bigint>;
  insertWorktree(
    row: Omit<
      WorktreeRow,
      | "created_at"
      | "last_used_at"
      | "removed_at"
      | "location"
      | "detached_commit"
      | "branch_source"
      | "branch_attempts"
      | "provisional_branch"
      | "external"
    > & { location?: string; provisional?: boolean; external?: boolean; detachedCommit?: string },
  ): Fx<WorktreeRow>;
  /** A live worktree of the owner's, in the project and workspace. */
  ownWorktree(ownerUserId: string, id: string, projectId: string, workspaceId: string): Fx<WorktreeRow>;
  /** Live worktrees of a project on a worker, the most recently used first. */
  listWorktrees(
    ownerUserId: string,
    projectId: string,
    workerId: string,
    workspaceId: string,
  ): Fx<readonly WorktreeRow[]>;
  /** Safety references on a worker. Used only after resolving a workspace the caller can access. */
  failedWorktreeReferences(workerId: string): Fx<readonly FailedWorktreeReference[]>;
  /** A generated branch name replaces the provisional one (unless another name was reported meanwhile). */
  renameWorktree(id: string, from: string, to: string): Fx<string[]>;
  /**
   * One generation for a provisional branch name, at most `max` in all. A worktree whose HEAD is no longer on the
   * provisional name (switched, renamed, detached) is kept instead. Undefined: nothing to name.
   */
  claimBranchName(id: string, max: number): Fx<WorktreeRow | undefined>;
  /** A provisional name stays for good (the worker refused: pushed, switched, renamed by hand). */
  keepBranch(id: string): Fx<void>;
  /** The user's requests (first and latest) and the agent's latest answer, bounded, for a branch name. */
  branchContext(threadId: string): Fx<{ readonly requests: string[]; readonly answer: string }>;
  /**
   * The live HEAD of one checkout of the worker's threads (GitHeads): their worktree's branch, or the workspace's
   * own checkout. Returns the threads that show a changed branch.
   */
  saveGitHead(workerId: string, threadIds: readonly string[], head: GitHeadValue, cwd?: string): Fx<string[]>;
}

export interface GitHeadValue {
  readonly branch: string;
  readonly detachedCommit: string;
}

export interface FailedWorktreeReference {
  id: string;
  path: string;
  kind: "worktree" | "workspace" | "thread";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function worktreeStore(sql: SqlClient.SqlClient, config: ConfigJournal): WorktreeStore {
  return {
    ...branchStore(sql),
    worktreeScopes: (ownerUserId, projectId, workerId) =>
      sql<Omit<WorktreeScopeRow, "version"> & { version: string }>`
            SELECT project_id, worker_id, settings, CAST(version AS TEXT) AS version FROM worktree_settings
             WHERE owner_user_id = ${ownerUserId}
               AND (project_id IS NULL OR project_id = ${projectId})
               AND (worker_id IS NULL OR worker_id = ${workerId})
             ORDER BY (project_id IS NOT NULL), (worker_id IS NOT NULL)`.pipe(
        Effect.map(jsonRows(sql, "settings")),
        Effect.map((rows) => rows.map((row) => ({ ...row, version: BigInt(row.version) }))),
      ),

    saveWorktreeScope: ({ ownerUserId, projectId, workerId, settings, expectedVersion }) =>
      Effect.gen(function* () {
        if ([projectId, workerId].some((id) => id !== null && !UUID.test(id)))
          return yield* Effect.fail(new Invalid("unknown scope"));
        const json = JSON.stringify(settings);

        const rows =
          expectedVersion === 0n
            ? yield* sql<{ version: string }>`
                  INSERT INTO worktree_settings (owner_user_id, project_id, worker_id, settings)
                  VALUES (${ownerUserId.toLowerCase()}, ${projectId?.toLowerCase() ?? null}, ${workerId?.toLowerCase() ?? null}, ${json})
                  ON CONFLICT DO NOTHING RETURNING CAST(version AS TEXT) AS version`
            : yield* sql<{ version: string }>`
                  UPDATE worktree_settings SET settings = ${json}, version = version + 1, updated_at = ${databaseNow(sql)}
                   WHERE owner_user_id = ${ownerUserId} AND version = ${expectedVersion}
                     AND project_id IS NOT DISTINCT FROM ${projectId}
                     AND worker_id IS NOT DISTINCT FROM ${workerId}
                  RETURNING CAST(version AS TEXT) AS version`;

        if (!rows[0]) return yield* Effect.fail(new WorktreeSettingsConflict("worktree settings changed elsewhere"));

        return BigInt(rows[0].version);
      }).pipe((fx) => config.projectTransaction(sql, fx)),

    insertWorktree: (row) =>
      sql<WorktreeRow>`
            INSERT INTO worktrees (id, owner_user_id, project_id, workspace_id, worker_id, repo_root, path, branch, base_ref,
                                   base_commit, location, branch_source, provisional_branch, external, detached_commit)
            VALUES (${row.id.toLowerCase()}, ${row.owner_user_id.toLowerCase()}, ${row.project_id.toLowerCase()}, ${row.workspace_id.toLowerCase()},
                    ${row.worker_id.toLowerCase()}, ${row.repo_root}, ${row.path}, ${row.branch}, ${row.base_ref}, ${row.base_commit},
                    ${row.location ?? ""}, ${row.provisional && !row.external ? "provisional" : "fixed"}, ${row.provisional ? row.branch : ""},
                    ${row.external ?? false}, ${row.detachedCommit ?? ""})
            ON CONFLICT (worker_id, path) WHERE removed_at IS NULL DO UPDATE SET last_used_at = ${databaseNow(sql)}
              WHERE worktrees.owner_user_id = EXCLUDED.owner_user_id
                AND worktrees.project_id = EXCLUDED.project_id AND worktrees.workspace_id = EXCLUDED.workspace_id
            RETURNING *`.pipe(
        worktreeRows(sql),
        Effect.flatMap((rows) => one(rows, "worktree")),
      ),

    ownWorktree: (ownerUserId, id, projectId, workspaceId) =>
      Effect.gen(function* () {
        if (!UUID.test(id)) return yield* Effect.fail(new NotFound("worktree not found"));

        return yield* one(
          yield* sql<WorktreeRow>`
                UPDATE worktrees SET last_used_at = ${databaseNow(sql)}
                 WHERE id = ${id} AND owner_user_id = ${ownerUserId} AND project_id = ${projectId}
                   AND workspace_id = ${workspaceId} AND removed_at IS NULL
                RETURNING *`.pipe(worktreeRows(sql)),
          "worktree",
        );
      }),

    listWorktrees: (ownerUserId, projectId, workerId, workspaceId) =>
      sql<WorktreeRow>`
            SELECT * FROM worktrees
             WHERE owner_user_id = ${ownerUserId} AND project_id = ${projectId}
               AND worker_id = ${workerId} AND removed_at IS NULL
               AND workspace_id = ${workspaceId}
             ORDER BY last_used_at DESC`.pipe(worktreeRows(sql)),

    failedWorktreeReferences: (workerId) =>
      sql<FailedWorktreeReference>`
        SELECT CAST(id AS TEXT) AS id, path, 'worktree' AS kind FROM worktrees WHERE worker_id = ${workerId}
        UNION ALL
        SELECT '', root_path, 'workspace' FROM project_workspaces WHERE worker_id = ${workerId}
        UNION ALL
        SELECT '', coalesce(t.cwd, ws.root_path), 'thread'
          FROM threads t LEFT JOIN project_workspaces ws ON ws.id = t.workspace_id
         WHERE t.worker_id = ${workerId} AND t.archived_at IS NULL AND t.deleted_at IS NULL
           AND coalesce(t.cwd, ws.root_path) <> ''`,

    renameWorktree: (id, from, to) =>
      Effect.gen(function* () {
        // The worker's GitHeads may report the new name before the command result arrives.
        yield* sql`UPDATE worktrees SET branch = ${to}, branch_source = 'generated'
                    WHERE id = ${id} AND branch IN (${from}, ${to}) AND branch_source = 'provisional'`;
        const rows = yield* sql<{ id: string }>`SELECT id FROM threads WHERE worktree_id = ${id}`;

        return rows.map((row) => row.id);
      }),
  };
}

/** Live heads and generated names of worktree branches (docs/worktrees.md). */
function branchStore(
  sql: SqlClient.SqlClient,
): Pick<WorktreeStore, "claimBranchName" | "keepBranch" | "branchContext" | "saveGitHead"> {
  return {
    claimBranchName: (id, max) =>
      Effect.gen(function* () {
        if (!UUID.test(id)) return undefined;
        yield* sql`UPDATE worktrees SET branch_source = 'kept'
                    WHERE id = ${id} AND branch_source = 'provisional'
                      AND (branch <> provisional_branch OR detached_commit <> '')`;

        const rows = yield* sql<WorktreeRow>`
              UPDATE worktrees SET branch_attempts = branch_attempts + 1
               WHERE id = ${id} AND ${ownerModule(sql, sql`worktrees.owner_user_id`, "threads")} AND NOT external AND branch_source = 'provisional' AND removed_at IS NULL AND branch_attempts < ${max}
              RETURNING *`.pipe(worktreeRows(sql));

        return rows[0];
      }),

    keepBranch: (id) =>
      sql`UPDATE worktrees SET branch_source = 'kept' WHERE id = ${id} AND branch_source = 'provisional'`.pipe(
        Effect.asVoid,
      ),

    branchContext: (threadId) =>
      Effect.gen(function* () {
        // Bound each input stream before merging. A provider turn can contain a private delegation
        // envelope, so only the separate, finalized user transcript represents speech.
        const typed = sql`SELECT ordinal, first_seq, substr(COALESCE(input->>'message',input->>'text',''),1,600) AS text
          FROM turns WHERE thread_id=${threadId} AND trigger IN ('user','goal','agent_bus')
            AND COALESCE(input->>'message',input->>'text','')<>''`;

        const spoken = sql`SELECT CAST(NULL AS INTEGER) AS ordinal, first_seq, substr(content->'userMessage'->>'text',1,600) AS text
          FROM thread_items WHERE thread_id=${threadId} AND turn_id IS NULL AND parent_item_id IS NULL
            AND type='user_message' AND status='completed' AND content->'userMessage'->'voiceTranscript'='true'
            AND content->'userMessage'->>'text'<>''`;

        const requests = yield* sql<{ text: string }>`
          WITH first AS (${typed} ORDER BY ordinal LIMIT 1),
               latest AS (${typed} ORDER BY ordinal DESC LIMIT 3),
               first_voice AS (${spoken} ORDER BY first_seq LIMIT 1),
               latest_voice AS (${spoken} ORDER BY first_seq DESC LIMIT 3)
          SELECT text FROM (
            SELECT * FROM first UNION SELECT * FROM latest
            UNION SELECT * FROM first_voice UNION SELECT * FROM latest_voice
          ) chosen ORDER BY CASE WHEN EXISTS (SELECT 1 FROM first_voice) THEN first_seq END NULLS LAST, ordinal`;

        const answer = yield* sql<{ text: string | null }>`
              SELECT substr(m.content->'agentMessage'->>'text',1,800) AS text FROM thread_items m
               WHERE m.thread_id = ${threadId} AND m.type = 'agent_message' ORDER BY m.first_seq DESC LIMIT 1`;

        const texts = requests.map((r) => r.text);

        return { requests: [...texts.slice(0, 1), ...texts.slice(1).slice(-3)], answer: answer[0]?.text ?? "" };
      }),

    saveGitHead: (workerId, threadIds, { branch, detachedCommit }, cwd) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const ids = threadIds.filter((id) => UUID.test(id));

          if (ids.length === 0) return [];

          // A thread in a subfolder may be in another repository: only threads at the workspace root report its checkout.
          const reported = sql`WITH reported AS (
                SELECT t.worktree_id, t.workspace_id, (t.cwd IS NULL OR t.cwd = ws.root_path) AS at_root
                  FROM threads t JOIN project_workspaces ws ON ws.id = t.workspace_id
                 WHERE t.id IN (${uuidSet(sql, ids)}) AND t.worker_id = ${workerId} AND ws.worker_id = t.worker_id
                   ${cwd === "" ? sql`AND NOT EXISTS (SELECT 1 FROM turns u WHERE u.thread_id=t.id AND u.worktree_switch_source_cwd IS NOT NULL)` : cwd ? sql`AND t.cwd = ${cwd}` : sql``}
 )`;

          const updateTree = sql`UPDATE worktrees AS w SET branch = coalesce(nullif(${branch}, ''), w.branch), detached_commit = ${detachedCommit}
                 WHERE w.id IN (SELECT worktree_id FROM reported) AND w.worker_id = ${workerId}
                   AND w.removed_at IS NULL
                   AND (w.branch, w.detached_commit) IS DISTINCT FROM (coalesce(nullif(${branch}, ''), w.branch), ${detachedCommit})
                RETURNING id`;

          const updateCheckout = sql`INSERT INTO checkout_heads (workspace_id, branch, detached_commit)
                SELECT DISTINCT workspace_id, ${branch}, ${detachedCommit} FROM reported WHERE worktree_id IS NULL AND at_root
                ON CONFLICT (workspace_id) DO UPDATE SET branch = EXCLUDED.branch,
                       detached_commit = EXCLUDED.detached_commit, updated_at = ${databaseNow(sql)}
                 WHERE (checkout_heads.branch, checkout_heads.detached_commit)
                       IS DISTINCT FROM (EXCLUDED.branch, EXCLUDED.detached_commit)
                RETURNING workspace_id`;

          if (!isSqlite(sql)) {
            const rows = yield* sql<{
              id: string;
            }>`${reported}, worktree AS (${updateTree}), checkout AS (${updateCheckout})
            SELECT id FROM threads WHERE deleted_at IS NULL AND archived_at IS NULL
             AND (worktree_id IN (SELECT id FROM worktree)
              OR (worktree_id IS NULL AND workspace_id IN (SELECT workspace_id FROM checkout)))`;

            return rows.map((row) => row.id);
          }

          const trees = yield* sql<{ id: string }>`${reported} ${updateTree}`;
          const checkouts = yield* sql<{ workspace_id: string }>`${reported} ${updateCheckout}`;

          if (trees.length === 0 && checkouts.length === 0) return [];

          const rows = yield* sql<{
            id: string;
          }>`SELECT id FROM threads WHERE deleted_at IS NULL AND archived_at IS NULL
          AND (worktree_id IN (${uuidSet(
            sql,
            trees.map((row) => row.id),
          )})
          OR (worktree_id IS NULL AND workspace_id IN (${uuidSet(
            sql,
            checkouts.map((row) => row.workspace_id),
          )})))`;

          return rows.map((row) => row.id);
        }),
      ),
  };
}
