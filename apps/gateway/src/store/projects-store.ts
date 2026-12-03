import { isSqlite, rowLock, databaseNow } from "./storage-sql.ts";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { ui } from "@canopy/contracts";
import { normalizeColor } from "@canopy/domain/design/color";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid, NotFound, one, type Fx } from "./errors.ts";
import { isAbsolutePath, normalizePath, pathKey, pathStyle, scratchBase } from "./paths.ts";
import type { ConfigJournal } from "./hooks.ts";
import { isUuid } from "./agent-bus-queries.ts";

export interface ProjectStore {
  /** Optional local id; config_items keeps the shared identity separately. */
  createProject(ownerUserId: string, name: string, id?: string): Fx<ui.Project>;
  lockProject(ownerUserId: string, projectId: string): Fx<void>;
  renameProject(ownerUserId: string, projectId: string, name: string): Fx<void>;
  setProjectColor(ownerUserId: string, projectId: string, color: string): Fx<string>;
  setProjectImage(ownerUserId: string, projectId: string, imageBase64: string): Fx<string>;
  archiveProject(ownerUserId: string, projectId: string): Fx<void>;
  createWorkspace(input: { projectId: string; workerId: string; rootPath: string; label: string }): Fx<ui.Workspace>;
  /** Another directory (same worker) or label; unset = unchanged. Threads keep their own directory. */
  updateWorkspace(
    ownerUserId: string,
    input: { workspaceId: string; rootPath?: string | undefined; label?: string | undefined },
  ): Fx<ui.Workspace>;
  /** Takes the project off the workspace's worker (archived): no new threads there, existing ones go on. */
  removeWorkspace(ownerUserId: string, workspaceId: string): Fx<ui.Workspace>;
  listProjects(ownerUserId: string): Fx<ui.Project[]>;
  projectsWithOrigin(ownerUserId: string, origin: string): Fx<readonly { id: string }[]>;
  setWorkspaceOrigin(ownerUserId: string, workspace: ui.Workspace, origin: string): Fx<void>;
}

/**
 * A workspace directory on a worker, normalized: absolute and not
 * already a workspace of the project there (`except`: the workspace being moved).
 */
const workspaceRoot = (
  sql: SqlClient.SqlClient,
  input: { projectId: string; workerId: string; rootPath: string; except?: string },
) =>
  Effect.gen(function* () {
    const { projectId, workerId, rootPath } = input;

    // A project spans workers (Linux, macOS, Windows): the path follows the worker's rules.
    const workers = yield* sql<{ os: string }>`
            SELECT w.os FROM workers w
             WHERE w.id = ${workerId} AND w.archived_at IS NULL AND w.revoked_at IS NULL`;

    const worker = workers[0];

    if (!worker) return yield* Effect.fail(new NotFound("worker not found"));
    const style = pathStyle(worker.os, rootPath);

    if (!isAbsolutePath(rootPath, style)) return yield* Effect.fail(new Invalid("root path must be absolute"));
    const root = normalizePath(rootPath, style);

    // The core asks the worker to validate existence; the worker checks again at thread start.
    const existing = yield* sql<{ id: string; root_path: string }>`
            SELECT id, root_path FROM project_workspaces
             WHERE project_id = ${projectId} AND worker_id = ${workerId} AND archived_at IS NULL`;

    const key = pathKey(root, style, worker.os);

    if (existing.some((w) => w.id !== input.except && pathKey(w.root_path, style, worker.os) === key)) {
      return yield* Effect.fail(new Invalid(`${root} is already a workspace of this project on this worker`));
    }

    return root;
  });

/** An active workspace of a project the user owns. */
const ownedWorkspace = (sql: SqlClient.SqlClient, ownerUserId: string, workspaceId: string) =>
  Effect.gen(function* () {
    return yield* one(
      yield* sql<{ id: string; project_id: string; worker_id: string; root_path: string; label: string }>`
              SELECT w.id, w.project_id, w.worker_id, w.root_path, w.label FROM project_workspaces w JOIN projects p ON p.id = w.project_id
               WHERE w.id = ${workspaceId} AND p.owner_user_id = ${ownerUserId} AND w.archived_at IS NULL AND p.archived_at IS NULL AND p.kind <> 'scratch'`,
      "workspace",
    );
  });

const listProjects = (sql: SqlClient.SqlClient, ownerUserId: string) =>
  sql.withTransaction(
    Effect.gen(function* () {
      // Provision lazily for existing users too. The owner index and project lock serialize
      // concurrent overview requests; no worker directory is created until CreateThread.
      yield* sql`INSERT INTO projects (id, owner_user_id, name, slug, kind)
            VALUES (${Bun.randomUUIDv7()}, ${ownerUserId}, 'No project', 'system-scratch', 'scratch')
            ON CONFLICT (owner_user_id) WHERE kind = 'scratch' DO NOTHING`;

      const scratch = (yield* sql<{
        id: string;
      }>`SELECT id FROM projects WHERE owner_user_id = ${ownerUserId} AND kind = 'scratch' ${rowLock(sql)}`)[0]!;

      const workers = yield* sql<{ id: string; os: string; scratch_root: string | null }>`
            SELECT w.id, w.os, w.capabilities->>'scratchRoot' AS scratch_root FROM workers w JOIN worker_configs c ON c.worker_id = w.id
            WHERE (w.owner_user_id IS NULL OR w.owner_user_id = ${ownerUserId})
              AND w.archived_at IS NULL AND w.revoked_at IS NULL`;

      const currentWorkspaces = yield* sql<{ id: string; worker_id: string; root_path: string }>`
        SELECT id,worker_id,root_path FROM project_workspaces
        WHERE project_id=${scratch.id} AND archived_at IS NULL`;

      const byWorker = new Map(currentWorkspaces.map((w) => [w.worker_id, w]));

      for (const worker of workers) {
        const root = worker.scratch_root;

        if (!root) continue;
        const style = pathStyle(worker.os, root);

        if (!isAbsolutePath(root, style)) continue;
        const base = scratchBase(root, ownerUserId, style);

        const current = byWorker.get(worker.id);

        if (!current)
          yield* sql`INSERT INTO project_workspaces (id, project_id, worker_id, root_path)
              VALUES (${Bun.randomUUIDv7()}, ${scratch.id}, ${worker.id}, ${base})`;
        else if (current.root_path !== base)
          yield* sql`UPDATE project_workspaces SET root_path = ${base} WHERE id = ${current.id}`;
      }

      const projects = yield* sql<{
        id: string;
        name: string;
        slug: string;
        kind: string;
        color: string;
        image_base64: string;
        created_at: Date;
        global_id: string;
      }>`
            SELECT p.id,p.name,p.slug,p.kind,COALESCE(p.color,'') AS color,COALESCE(p.image_base64,'') AS image_base64,
              p.created_at,COALESCE(c.global_id,'') AS global_id
            FROM projects p LEFT JOIN config_items c ON c.owner_user_id=p.owner_user_id AND c.kind='project' AND c.local_id=CAST(p.id AS TEXT)
            WHERE p.owner_user_id = ${ownerUserId} AND p.archived_at IS NULL ORDER BY (p.kind = 'scratch') DESC, p.created_at`;

      const workspaces = yield* sql<{
        id: string;
        project_id: string;
        worker_id: string;
        root_path: string;
        label: string;
        git_origin: string;
      }>`
            SELECT w.id, w.project_id, w.worker_id, w.root_path, w.label, w.git_origin FROM project_workspaces w
              JOIN projects p ON p.id = w.project_id JOIN workers host ON host.id = w.worker_id
             WHERE p.owner_user_id = ${ownerUserId} AND w.archived_at IS NULL
               AND (p.kind <> 'scratch' OR (host.archived_at IS NULL AND host.revoked_at IS NULL
                 AND (host.owner_user_id IS NULL OR host.owner_user_id = ${ownerUserId})
                 AND coalesce(host.capabilities->>'scratchRoot', '') <> ''))
             ORDER BY w.created_at`;

      const byProject = new Map<string, ui.Workspace[]>();

      for (const w of workspaces) {
        const group = byProject.get(w.project_id) ?? [];
        group.push(
          create(ui.WorkspaceSchema, {
            id: w.id,
            projectId: w.project_id,
            workerId: w.worker_id,
            rootPath: w.root_path,
            label: w.label,
            gitOrigin: w.git_origin,
          }),
        );
        byProject.set(w.project_id, group);
      }

      return projects.map((p) =>
        create(ui.ProjectSchema, {
          ...p,
          globalId: p.global_id,
          imageBase64: p.image_base64,
          createdAt: timestampFromDate(new Date(p.created_at)),
          workspaces: byProject.get(p.id) ?? [],
        }),
      );
    }),
  );

const setProjectColor = (
  sql: SqlClient.SqlClient,
  config: ConfigJournal,
  ownerUserId: string,
  projectId: string,
  color: string,
) =>
  config.projectTransaction(
    sql,
    Effect.gen(function* () {
      if (!isUuid(projectId)) return yield* Effect.fail(new Invalid("Choose a valid project."));
      const trimmed = color.trim();
      const normalized = trimmed ? normalizeColor(trimmed) : "";

      if (normalized === undefined) return yield* Effect.fail(new Invalid("Enter a color as #RGB or #RRGGBB."));

      return yield* updateProjectAppearance(sql, ownerUserId, projectId, "color", normalized);
    }),
  );

const setProjectImage = (
  sql: SqlClient.SqlClient,
  config: ConfigJournal,
  ownerUserId: string,
  projectId: string,
  imageBase64: string,
) =>
  config.projectTransaction(
    sql,
    Effect.gen(function* () {
      if (!isUuid(projectId)) return yield* Effect.fail(new Invalid("Choose a valid project."));

      return yield* updateProjectAppearance(sql, ownerUserId, projectId, "image_base64", imageBase64);
    }),
  );

function updateProjectAppearance(
  sql: SqlClient.SqlClient,
  ownerUserId: string,
  projectId: string,
  column: "color" | "image_base64",
  value: string,
) {
  return Effect.gen(function* () {
    const [project] = yield* sql<{ id: string }>`
      UPDATE projects SET ${sql(column)} = ${value}, updated_at = ${databaseNow(sql)}
      WHERE id = ${projectId} AND owner_user_id = ${ownerUserId}
        AND kind = 'project' AND archived_at IS NULL RETURNING id`;

    if (!project) return yield* Effect.fail(new NotFound("project not found or is system-managed"));

    return project.id;
  });
}

export function projectStore(sql: SqlClient.SqlClient, config: ConfigJournal): ProjectStore {
  return {
    createProject: (ownerUserId, name, shared) =>
      Effect.gen(function* () {
        const trimmed = name.trim();

        if (!trimmed) return yield* Effect.fail(new Invalid("project name is required"));

        if (trimmed.length > 200 || /[\r\n\p{Cc}]/u.test(trimmed))
          return yield* Effect.fail(new Invalid("project name must be one line with 1–200 characters"));
        const id = shared?.toLowerCase() ?? Bun.randomUUIDv7();
        const slug = `${slugify(trimmed)}-${id.slice(-6)}`;
        yield* sql`INSERT INTO projects (id, owner_user_id, name, slug) VALUES (${id}, ${ownerUserId.toLowerCase()}, ${trimmed}, ${slug})`;

        return create(ui.ProjectSchema, { id, name: trimmed, slug, kind: "project", workspaces: [] });
      }).pipe((fx) => config.projectTransaction(sql, fx)),

    lockProject: (ownerUserId, projectId) =>
      Effect.gen(function* () {
        yield* config.lock(sql, ownerUserId);

        const rows = yield* sql`SELECT id FROM projects WHERE id = ${projectId}
              AND owner_user_id = ${ownerUserId} AND kind = 'project' AND archived_at IS NULL ${rowLock(sql)}`;

        if (!rows.length) return yield* Effect.fail(new NotFound("project not found or is system-managed"));
      }),

    renameProject: (ownerUserId, projectId, name) =>
      Effect.gen(function* () {
        const trimmed = name.trim();

        if (!trimmed || trimmed.length > 200 || /[\r\n\p{Cc}]/u.test(trimmed))
          return yield* Effect.fail(new Invalid("project name must be one line with 1–200 characters"));

        const rows =
          yield* sql`UPDATE projects SET name = ${trimmed}, updated_at = ${databaseNow(sql)} WHERE id = ${projectId}
              AND owner_user_id = ${ownerUserId} AND kind = 'project' AND archived_at IS NULL RETURNING id`;

        if (!rows.length) return yield* Effect.fail(new NotFound("project not found or is system-managed"));
      }).pipe((fx) => config.projectTransaction(sql, fx)),

    setProjectColor: (ownerUserId, projectId, color) => setProjectColor(sql, config, ownerUserId, projectId, color),

    setProjectImage: (ownerUserId, projectId, imageBase64) =>
      setProjectImage(sql, config, ownerUserId, projectId, imageBase64),

    archiveProject: (ownerUserId, projectId) =>
      Effect.gen(function* () {
        const rows =
          yield* sql`UPDATE projects SET archived_at = ${databaseNow(sql)}, updated_at = ${databaseNow(sql)} WHERE id = ${projectId}
              AND owner_user_id = ${ownerUserId} AND kind = 'project' AND archived_at IS NULL RETURNING id`;

        if (!rows.length) return yield* Effect.fail(new NotFound("project not found or is system-managed"));
        yield* sql`UPDATE schedules SET status = 'cancelled', next_run_at = NULL, lease_owner = NULL, lease_until = NULL, version = version + 1
              WHERE project_id = ${projectId} AND status IN ('active', 'paused')`;
      }).pipe((fx) => config.projectTransaction(sql, fx)),

    createWorkspace: ({ projectId: projectInput, workerId: workerInput, rootPath, label }) =>
      Effect.gen(function* () {
        const projectId = projectInput.toLowerCase();
        const workerId = workerInput.toLowerCase();

        const project = yield* one(
          yield* sql<{
            kind: string;
          }>`SELECT kind FROM projects WHERE id = ${projectId} AND archived_at IS NULL ${rowLock(sql, sql`FOR SHARE`)}`,
          "project",
        );

        if (project.kind === "scratch")
          return yield* Effect.fail(new Invalid("scratch workspaces are managed automatically"));
        const root = yield* workspaceRoot(sql, { projectId, workerId, rootPath });
        const id = Bun.randomUUIDv7();
        yield* sql`
                INSERT INTO project_workspaces (id, project_id, worker_id, root_path, label)
                VALUES (${id}, ${projectId}, ${workerId}, ${root}, ${label})`;

        return create(ui.WorkspaceSchema, { id, projectId, workerId, rootPath: root, label });
      }).pipe((fx) => config.projectTransaction(sql, fx)),

    updateWorkspace: (ownerUserId, { workspaceId, rootPath, label }) =>
      Effect.gen(function* () {
        const current = yield* ownedWorkspace(sql, ownerUserId, workspaceId);

        const root =
          rootPath === undefined
            ? current.root_path
            : yield* workspaceRoot(sql, {
                projectId: current.project_id,
                workerId: current.worker_id,
                rootPath,
                except: current.id,
              });

        const nextLabel = label ?? current.label;
        yield* sql`UPDATE project_workspaces SET root_path = ${root}, label = ${nextLabel},
          git_origin = CASE WHEN root_path = ${root} THEN git_origin ELSE '' END WHERE id = ${workspaceId}`;

        return create(ui.WorkspaceSchema, {
          id: current.id,
          projectId: current.project_id,
          workerId: current.worker_id,
          rootPath: root,
          label: nextLabel,
        });
      }).pipe((fx) => config.projectTransaction(sql, fx)),

    removeWorkspace: (ownerUserId, workspaceId) =>
      Effect.gen(function* () {
        const current = yield* ownedWorkspace(sql, ownerUserId, workspaceId);
        yield* sql`UPDATE project_workspaces SET archived_at = ${databaseNow(sql)} WHERE id = ${workspaceId} AND archived_at IS NULL`;

        return create(ui.WorkspaceSchema, {
          id: current.id,
          projectId: current.project_id,
          workerId: current.worker_id,
          rootPath: current.root_path,
          label: current.label,
        });
      }).pipe((fx) => config.projectTransaction(sql, fx)),

    listProjects: (ownerUserId) => listProjects(sql, ownerUserId.toLowerCase()),
    projectsWithOrigin: (ownerUserId, origin) => sql<{ id: string }>`SELECT p.id FROM projects p
      LEFT JOIN config_items c ON c.owner_user_id=p.owner_user_id AND c.kind='project' AND c.local_id=CAST(p.id AS TEXT)
      WHERE p.owner_user_id=${ownerUserId} AND p.archived_at IS NULL AND p.kind='project'
      AND (CASE WHEN EXISTS(SELECT 1 FROM project_workspaces w WHERE w.project_id=p.id AND w.archived_at IS NULL)
        THEN NOT EXISTS(SELECT 1 FROM project_workspaces w WHERE w.project_id=p.id AND w.archived_at IS NULL
          AND w.git_origin<>${origin})
        ELSE c.fields->'origin'->>'value'=${origin} AND NOT EXISTS(SELECT 1 FROM ${isSqlite(sql) ? sql`json_each` : sql`jsonb_each`}(c.fields) f
          WHERE f.key LIKE 'originAmbiguous.%' AND f.value->>'value'=${origin}) END)`,
    setWorkspaceOrigin: (ownerUserId, workspace, origin) =>
      sql`UPDATE project_workspaces AS w SET git_origin = ${origin} FROM projects p
        WHERE w.id = ${workspace.id} AND w.project_id = p.id AND p.owner_user_id = ${ownerUserId}
          AND w.worker_id = ${workspace.workerId} AND w.root_path = ${workspace.rootPath}
          AND w.archived_at IS NULL AND p.archived_at IS NULL AND p.kind <> 'scratch'`.pipe(Effect.asVoid, (fx) =>
        config.projectTransaction(sql, fx),
      ),
  };
}

function slugify(name: string): string {
  return (
    name
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "project"
  );
}
