import { homedir } from "node:os";
import { join } from "node:path";

// Set by the gateway build. A released binary decides the database format before
// looking at legacy credentials, including when those credentials are still installed.
declare const CANOPY_SQLITE_RUNTIME_READY: boolean;
export const sqliteRuntimeReady = typeof CANOPY_SQLITE_RUNTIME_READY === "undefined" || CANOPY_SQLITE_RUNTIME_READY;

type Environment = NodeJS.ProcessEnv;

export function gatewayDatabaseEnvironment(env: Environment): Environment {
  if (env["CANOPY_SQLITE_PATH"] || !sqliteRuntimeReady || env["CANOPY_GATEWAY_ROLE"] === "desktop") return env;

  // Older Compose manifests mount either no database volume or a read-only
  // credential volume. The host launcher selects a durable writable target explicitly.
  if (env["CANOPY_INSTALL_KIND"] === "docker" && env["CANOPY_DATABASE_URL"]) return env;
  const state = env["STATE_DIRECTORY"]?.split(":")[0];
  const base = state || join(env["XDG_DATA_HOME"] || join(env["HOME"] || homedir(), ".local", "share"), "canopy");

  return { ...env, CANOPY_SQLITE_PATH: join(base, "database", "gateway.sqlite") };
}
