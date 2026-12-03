import { existsSync } from "node:fs";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { gatewayRuntime } from "./runtime.ts";
import { inspectSealedSecrets, rotateSealedSecrets } from "./store/secret-rotation.ts";
import { loadSecretsKeyRing, type SecretsKeyRing } from "./store/secrets-key-ring.ts";

const USAGE = `Usage:
  canopy-gateway secrets status
  canopy-gateway secrets rotate

status counts project secrets and logins per encryption key ID (env-v1 is CANOPY_SECRETS_KEY without a row binding).
rotate re-encrypts them with CANOPY_SECRETS_ACTIVE_KEY_ID, bound to their rows; without it, back to CANOPY_SECRETS_KEY.
Use the gateway's own environment, including CANOPY_SECRETS_KEYS. The gateway may keep running.
Each rewritten row revokes that secret's or login's active grants and login approvals, as any change does.
Agents in running turns must request them again; prefer a quiet period.`;

interface SecretsOutput {
  readonly out: (line: string) => void;
  readonly error: (line: string) => void;
}

/** One-shot operator command (docs/secrets.md, "Koperta i rotacja klucza"). Prints counts, never values or keys. */
export async function secretsCli(
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  output: SecretsOutput = { out: console.log, error: console.error },
): Promise<number> {
  const [action, ...rest] = args;

  if (args.length === 1 && (action === "--help" || action === "help")) {
    output.out(USAGE);

    return 0;
  }

  if ((action !== "status" && action !== "rotate") || rest.length) {
    output.error(USAGE);

    return 64;
  }

  let ring: SecretsKeyRing;

  try {
    ring = loadSecretsKeyRing(env);
  } catch (error) {
    // The key ring's messages name variables and key IDs only.
    output.error(error instanceof Error ? error.message : "Check CANOPY_SECRETS_KEY and CANOPY_SECRETS_KEYS.");

    return 78;
  }

  const sqlitePath = env["CANOPY_SQLITE_PATH"];

  if (sqlitePath && !existsSync(sqlitePath)) {
    output.error("No gateway database at CANOPY_SQLITE_PATH. Check the path, then retry.");

    return 78;
  }

  let runtime: ReturnType<typeof gatewayRuntime>;

  try {
    runtime = gatewayRuntime(env, { databaseDiagnostics: false });
  } catch {
    output.error("The gateway database is not ready. Start or migrate the gateway first.");

    return 78;
  }

  try {
    const { tables, unreadable } = await runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        if (action === "status") return { tables: yield* inspectSealedSecrets(sql), unreadable: 0 };
        const rotated = yield* rotateSealedSecrets(sql, ring);

        return { tables: rotated, unreadable: rotated.reduce((sum, table) => sum + table.unreadable, 0) };
      }),
    );

    output.out(JSON.stringify({ activeKeyId: ring.activeKeyId, tables }, null, 2));

    return unreadable ? 1 : 0;
  } catch {
    // Driver errors can carry connection details; values never reach this message.
    output.error("The secrets command failed. Check that the gateway database is reachable, then retry.");

    return 1;
  } finally {
    await runtime.dispose();
  }
}
