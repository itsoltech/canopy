import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, normalize } from "node:path";
import { create } from "@bufbuild/protobuf";
import { ImportProjectSchema, type ImportProject } from "@canopy/contracts";
import { maskText, type Masker } from "./masking.ts";
import type { ScanContext } from "./scan-types.ts";
import type { T3Database } from "./t3-database.ts";

/** Project roots and worktrees are paths on this worker, independently of the SQLite source directory. */
export function t3Directory(path: string, masker: Masker) {
  const masked = maskText(path, masker);

  if (/[\p{Cc}]/u.test(path)) return { directory: masked.replace(/[\p{Cc}]/gu, "�"), available: false };

  if (masked !== path || !isAbsolute(path)) return { directory: masked, available: false };

  try {
    const real = realpathSync(path);
    const directory = maskText(real, masker);
    accessSync(real, constants.R_OK | constants.X_OK);

    return { directory, available: directory === real && statSync(real).isDirectory() };
  } catch {
    return { directory: normalize(path), available: false };
  }
}

export function* t3ProjectRows(source: T3Database) {
  if (!source.tables.has("projection_projects")) return;
  const fields = source.db.query<{ name: string }, []>("PRAGMA main.table_info(projection_projects)").all();
  const has = (name: string) => fields.some((f) => f.name === name);

  const rows = source.db.query<
    {
      id: string;
      title: string;
      path: string;
      model: string | null;
      envMode: string | null;
      hasScripts: number;
      hasAutoPull: number;
      deleted: number;
    },
    []
  >(
    `SELECT project_id AS id,
       ${has("title") ? "CASE WHEN length(CAST(title AS BLOB)) <= 65536 THEN coalesce(title,'') ELSE '' END" : "''"} AS title,
       ${
         has("default_model_selection_json")
           ? "CASE WHEN length(CAST(default_model_selection_json AS BLOB)) <= 16384 THEN default_model_selection_json END"
           : "NULL"
       } AS model,
       ${
         has("default_thread_env_mode")
           ? "CASE WHEN default_thread_env_mode IN ('local','worktree') THEN default_thread_env_mode END"
           : "NULL"
       } AS envMode,
       ${has("scripts_json") ? "coalesce(trim(scripts_json),'') NOT IN ('','[]')" : "0"} AS hasScripts,
       ${has("auto_pull") ? "auto_pull IS NOT NULL" : "0"} AS hasAutoPull,
       CASE WHEN length(CAST(workspace_root AS BLOB)) <= 32768 THEN coalesce(workspace_root,'') ELSE '' END AS path,
       ${has("deleted_at") ? "deleted_at IS NOT NULL" : "0"} AS deleted FROM projection_projects
       WHERE length(CAST(project_id AS BLOB)) BETWEEN 1 AND 1024 ORDER BY project_id`,
  );

  yield* rows.iterate();
}

export function t3Project(title: string, path: string, masker: Masker): ImportProject {
  const place = t3Directory(path, masker);

  const name =
    maskText(title, masker)
      .replace(/[\p{Cc}]+/gu, " ")
      .trim() ||
    basename(place.directory) ||
    place.directory ||
    "Untitled project";

  return create(ImportProjectSchema, { ...place, name: name.slice(0, 200) });
}

/** Read the newest store first; retain its tombstones so an old checkout cannot resurrect a deleted project. */
export function readT3Projects(
  source: T3Database,
  context: ScanContext,
  inventory: Map<string, ImportProject | null>,
  directories: Set<string>,
  projects: ImportProject[],
) {
  const found = new Map<string, ImportProject | null>();
  let complete = true;

  for (const row of t3ProjectRows(source)) {
    if (context.full(inventory.size + found.size >= 20_000)) {
      complete = false;
      break;
    }

    if (inventory.has(row.id)) continue;
    found.set(row.id, row.deleted ? null : t3Project(row.title, row.path, context.masker));
  }

  source.check();

  for (const [id, project] of found) {
    inventory.set(id, project);

    if (project && !directories.has(project.directory)) {
      projects.push(project);
      directories.add(project.directory);
    }
  }

  return complete;
}
