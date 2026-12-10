import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrapSqlite } from "@canopy/db/sqlite-bootstrap";
import { ensureDevUser, gatewayRuntime } from "../../../apps/gateway/src/runtime.ts";
import { connectScriptedWorkers } from "./scripted-gateway-workers.ts";
import type { ScriptedWorkerOptions } from "./scripted-worker.ts";
import type { ScriptedTestGateway } from "./gateway.ts";
import { startGatewayRpc, type GatewayRpcOptions } from "./gateway-rpc.ts";

/** Reopen the same private gateway file and key to exercise restart with fresh services and RPC connections. */
export async function startSqliteTestGateway(file: string, secretsKey: Buffer, options: GatewayRpcOptions = {}) {
  await bootstrapSqlite({ sqlitePath: file });

  const runtime = gatewayRuntime(
    { CANOPY_SQLITE_PATH: file, CANOPY_SECRETS_KEY: secretsKey.toString("base64") },
    { databaseDiagnostics: !!options.diagnostics },
  );

  try {
    const userId = await ensureDevUser(runtime, "dev@localhost");
    const rpc = await startGatewayRpc(runtime, userId, secretsKey, { ...options, sqlitePath: file });

    return {
      ...rpc,
      runtime,
      userId,
      close: async (disconnect?: () => void) => {
        try {
          await rpc.close(disconnect);
        } finally {
          await runtime.dispose();
        }
      },
    };
  } catch (error) {
    await runtime.dispose();
    throw error;
  }
}

type ScriptedOptions = GatewayRpcOptions & { worker?: ScriptedWorkerOptions };

/** Use a caller-owned file when a test needs to restart the complete gateway with the original worker. */
export async function openScriptedSqliteTestGateway(
  file: string,
  secretsKey: Buffer,
  options: ScriptedOptions,
  worker?: Pick<ScriptedTestGateway, "workerId" | "workerCredential">,
): Promise<ScriptedTestGateway> {
  const gateway = await startSqliteTestGateway(file, secretsKey, options);

  try {
    const { disconnect, ...workers } = await connectScriptedWorkers(
      gateway.runtime,
      gateway,
      gateway.userId,
      options.worker,
      worker,
    );

    return { ...gateway, ...workers, secretsKey, close: () => gateway.close(disconnect) };
  } catch (error) {
    await gateway.close();
    throw error;
  }
}

/** A fresh on-disk gateway with the same scripted worker registration and configuration as PostgreSQL. */
export async function startScriptedSqliteTestGateway(options: ScriptedOptions = {}): Promise<ScriptedTestGateway> {
  const directory = await mkdtemp(join(tmpdir(), "canopy-scripted-gateway-"));

  try {
    const gateway = await openScriptedSqliteTestGateway(join(directory, "gateway.sqlite"), randomBytes(32), options);

    return {
      ...gateway,
      close: async () => {
        try {
          await gateway.close();
        } finally {
          await rm(directory, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
