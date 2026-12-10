import { constants, Database } from "bun:sqlite";
import { lstatSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ConfinementError } from "./read.ts";

export const t3Stores = ["statev2.sqlite", "state.sqlite"] as const;

export type T3Store = (typeof t3Stores)[number];

function regular(path: string) {
  const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });

  if (stat && (!stat.isFile() || stat.nlink !== 1n))
    throw new ConfinementError("the T3 database contains a linked or special file");

  return stat;
}

/** A live WAL reader uses SQLite's transaction and read-only WAL index. A closed WAL database has neither
 * sidecar: immutable access avoids creating them, and its inode, change time and WAL absence are rechecked. */
export function openT3(root: string, name: T3Store) {
  if (realpathSync(root) !== root) throw new ConfinementError("the T3 source directory changed");
  const path = join(root, name);
  const main = regular(path);

  if (!main) return undefined;
  const wal = regular(path + "-wal");
  const shm = regular(path + "-shm");

  if (regular(path + "-journal") || (wal && !shm))
    throw new Error("the T3 database needs recovery; open and close T3 Code before importing");
  const uri = pathToFileURL(path).href.replace(/^file:\/\/([^/])/, "file:////$1");
  const options = wal ? "mode=ro&readonly_shm=1" : "immutable=1";

  const db = new Database(
    `${uri}?${options}`,
    constants.SQLITE_OPEN_READONLY | constants.SQLITE_OPEN_URI | constants.SQLITE_OPEN_NOFOLLOW,
  );

  const check = () => {
    const current = regular(path);
    const log = regular(path + "-wal");
    const shared = regular(path + "-shm");

    if (
      realpathSync(root) !== root ||
      current?.dev !== main.dev ||
      current.ino !== main.ino ||
      log?.dev !== wal?.dev ||
      log?.ino !== wal?.ino ||
      shared?.ino !== shm?.ino ||
      regular(path + "-journal") ||
      (!wal && current.ctimeNs !== main.ctimeNs)
    )
      throw new Error("the T3 database changed while it was read; scan again");
  };

  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN");

    // Pin the read transaction and restrict every source relation to ordinary tables (never views or virtual tables).
    const tables = new Set(
      db
        .query<{ name: string; schema: string; type: string }, []>("PRAGMA main.table_list")
        .all()
        .filter((r) => r.schema === "main" && r.type === "table")
        .map((r) => r.name),
    );

    check();

    return { root, db, tables, check, [Symbol.dispose]: () => db.close() };
  } catch (error) {
    db.close();
    throw error;
  }
}

export type T3Database = NonNullable<ReturnType<typeof openT3>>;
