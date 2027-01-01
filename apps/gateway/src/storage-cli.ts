import { parseArgs } from "node:util";
import { DatabaseMigrationError } from "@canopy/db/migration-source";
import { requiredSqlitePath } from "./database-path.ts";

const USAGE = `Usage:
  canopy-gateway storage inspect [--summary]
  canopy-gateway storage reclaim --offline

inspect reports page allocation and reusable space. Use --summary to skip the table and index scan.
reclaim rebuilds the SQLite file with VACUUM while the gateway is stopped.`;

interface StorageOutput {
  readonly out: (line: string) => void;
  readonly error: (line: string) => void;
}

/** One-shot operator command: no migrations, application services, or supervisor. */
export async function storageCli(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  output: StorageOutput = { out: console.log, error: console.error },
): Promise<number> {
  if (args.length === 1 && (args[0] === "--help" || args[0] === "help")) {
    output.out(USAGE);

    return 0;
  }

  const [action, ...rest] = args;
  const summary = action === "inspect" && rest.length === 1 && rest[0] === "--summary";

  try {
    if (action === "reclaim") {
      const { values } = parseArgs({
        args: rest,
        options: { offline: { type: "boolean" } },
        strict: true,
        allowPositionals: false,
      });

      if (!values.offline) {
        output.error("SQLite reclaim requires --offline and rewrites the entire database file.");

        return 64;
      }
    } else if (action !== "inspect" || (rest.length && !summary)) {
      output.error(USAGE);

      return 64;
    }
  } catch {
    // Do not echo arbitrary arguments: an operator may have accidentally passed credentials.
    output.error(USAGE);

    return 64;
  }

  let path: string;

  try {
    path = requiredSqlitePath(env);
  } catch (error) {
    if (!(error instanceof DatabaseMigrationError)) throw error;
    output.error(error.message);

    return 78;
  }

  try {
    const { inspectSqliteStorage, reclaimSqliteStorage } = await import("./maintenance/sqlite-storage.ts");
    const installationId = env["CANOPY_SQLITE_EXPECTED_ID"];

    const report =
      action === "inspect"
        ? inspectSqliteStorage(path, summary, installationId)
        : await reclaimSqliteStorage(path, installationId);

    output.out(JSON.stringify(report, null, 2));

    return 0;
  } catch {
    output.error("SQLite storage command failed. Check the gateway state, database file and available disk space.");

    return 1;
  }
}
