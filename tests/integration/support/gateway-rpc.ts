import { createClient } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import { ui } from "@canopy/contracts";
import type { AttachmentLimits } from "@canopy/domain";
import { GatewayCore, type GatewayCoreOptions } from "@canopy/gateway/core";
import { sqliteStorageRoots } from "@canopy/logs/desktop-storage";
import { startGrpcServer } from "@canopy/transport";
import { ServerSqliteMigration } from "../../../apps/gateway/src/api/server-sqlite-migration.ts";
import { gatewayProcessApi } from "../../../apps/gateway/src/api/process-routes.ts";
import type { BotModel } from "../../../apps/gateway/src/bots/types.ts";
import type { PushRelayOptions } from "../../../apps/gateway/src/push/relay.ts";
import type { CoreRuntime } from "../../../apps/gateway/src/core/core-context.ts";

export const SERVICE_TOKEN = "t".repeat(48);

export interface GatewayRpcOptions {
  role?: GatewayCoreOptions["role"];
  sqlitePath?: string;
  mobilePush?: PushRelayOptions;
  managedMobilePush?: Omit<NonNullable<GatewayCoreOptions["managedMobilePush"]>, "secretsKey">;
  skillSources?: GatewayCoreOptions["skillSources"];
  cliLatest?: GatewayCoreOptions["cliLatest"];
  updates?: GatewayCoreOptions["updates"];
  github?: GatewayCoreOptions["github"];
  attachmentLimits?: AttachmentLimits;
  backgroundGraceMs?: number;
  threadRepairDelaysMs?: readonly number[];
  botModel?: BotModel;
  botClock?: GatewayCoreOptions["botClock"];
  proxyAccountsClock?: GatewayCoreOptions["proxyAccountsClock"];
  quotaClock?: GatewayCoreOptions["quotaClock"];
  messengerTransport?: GatewayCoreOptions["messengerTransport"];
  secretTtlMs?: number;
  watchProbeMs?: number;
  sequenceWatchRefreshMs?: number;
  feedCheckMs?: number;
  worktreeRefsTimeoutMs?: number;
  connectorTestTimeoutMs?: number;
  log?: GatewayCoreOptions["log"];
  diagnostics?: boolean;
  logSources?: GatewayCoreOptions["logSources"];
  diagnosticsLogDirectory?: string;
  diagnosticsStorage?: GatewayCoreOptions["diagnosticsStorage"];
}

export async function startGatewayRpc(
  runtime: CoreRuntime,
  userId: string,
  secretsKey: Buffer,
  options: GatewayRpcOptions,
) {
  // Non-live worker tests must not depend on public CLI registries or their network timeouts.
  const cliRegistry =
    options.cliLatest || process.env["CANOPY_LIVE"] === "1"
      ? undefined
      : Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch: () => Response.json({ latest: "0.0.0", version: "0.0.0" }),
        });

  const diagnosticsStorage =
    options.diagnosticsStorage && options.sqlitePath
      ? {
          ...options.diagnosticsStorage,
          roots: () => {
            const roots = options.diagnosticsStorage!.roots();

            return roots.some((root) => root.category === "database")
              ? roots
              : [...roots, ...sqliteStorageRoots(options.sqlitePath!)];
          },
        }
      : options.diagnosticsStorage;

  const core = new GatewayCore({
    ...(options.role && { role: options.role }),
    serverSqliteMigration: ServerSqliteMigration.open(
      options.role ?? "server",
      options.sqlitePath,
      options.updates?.kind,
    ),
    ...(options.managedMobilePush && { managedMobilePush: { ...options.managedMobilePush, secretsKey } }),
    relaySettingsKey: secretsKey,
    browserMaskRoot: secretsKey,
    ...(options.skillSources && { skillSources: options.skillSources }),
    runtime,
    instanceId: "test",
    userId,
    sshSecretsKey: secretsKey,
    ...(options.messengerTransport && { messengerTransport: options.messengerTransport }),
    ...(options.logSources && { logSources: options.logSources }),
    ...(options.diagnosticsLogDirectory && { diagnosticsLogDirectory: options.diagnosticsLogDirectory }),
    ...(diagnosticsStorage && { diagnosticsStorage }),
    ...(cliRegistry && {
      cliLatest: {
        sources: {
          "agent-browser": cliRegistry.url.href,
          "agent-desktop": cliRegistry.url.href,
          "agent-device": cliRegistry.url.href,
          claude: cliRegistry.url.href,
          codex: cliRegistry.url.href,
          grok: cliRegistry.url.href,
          antigravity: cliRegistry.url.href,
        },
        allowHttpForTests: true,
      },
    }),
    ...(options.cliLatest && { cliLatest: options.cliLatest }),
    ...(options.updates && { updates: options.updates }),
    ...(options.github && { github: options.github }),
    ...(options.secretTtlMs !== undefined && { secretTtlMs: options.secretTtlMs }),
    ...(options.watchProbeMs !== undefined && { watchProbeMs: options.watchProbeMs }),
    ...(options.sequenceWatchRefreshMs !== undefined && { sequenceWatchRefreshMs: options.sequenceWatchRefreshMs }),
    ...(options.feedCheckMs !== undefined && { feedCheckMs: options.feedCheckMs }),
    ...(options.worktreeRefsTimeoutMs !== undefined && { worktreeRefsTimeoutMs: options.worktreeRefsTimeoutMs }),
    ...(options.connectorTestTimeoutMs !== undefined && { connectorTestTimeoutMs: options.connectorTestTimeoutMs }),
    ...(options.botModel && { botModel: options.botModel }),
    ...(options.botClock && { botClock: options.botClock }),
    ...(options.proxyAccountsClock && { proxyAccountsClock: options.proxyAccountsClock }),
    ...(options.quotaClock && { quotaClock: options.quotaClock }),
    ...(options.attachmentLimits && { attachmentLimits: options.attachmentLimits }),
    ...(options.backgroundGraceMs !== undefined && { backgroundGraceMs: options.backgroundGraceMs }),
    ...(options.threadRepairDelaysMs && { threadRepairDelaysMs: options.threadRepairDelaysMs }),
    log:
      options.log ?? ((m) => (process.env["CANOPY_TEST_LOG"] === "1" || m.startsWith("agent bus")) && console.error(m)),
  });

  const stopCore = async (disconnect?: () => void) => {
    await core.stopSweep();
    await core.mobilePush.close();
    await core.messengers.stop();
    await core.bots.stop();
    disconnect?.();
    await core.link.shutdown();
    await core.diagnostics.stop();
  };

  const grpc = await (async () => {
    try {
      const processApi = gatewayProcessApi(core, SERVICE_TOKEN);
      await core.mobilePush.initialize(options.role === "desktop" ? undefined : () => options.mobilePush);

      return await startGrpcServer({
        routes: processApi.routes,
        interceptors: [...(options.diagnostics ? [core.diagnostics.interceptor] : []), processApi.auth],
        readMaxBytes: processApi.readMaxBytes,
      });
    } catch (error) {
      try {
        await stopCore();
      } finally {
        await cliRegistry?.stop(true);
      }

      throw error;
    }
  })();

  const api = createClient(
    ui.GatewayService,
    createGrpcTransport({
      baseUrl: grpc.url,
      interceptors: [
        (next) => (request) => (request.header.set("authorization", `Bearer ${SERVICE_TOKEN}`), next(request)),
      ],
    }),
  );

  return {
    api,
    core,
    grpcUrl: grpc.url,
    close: async (disconnect?: () => void) => {
      try {
        await stopCore(disconnect);
      } finally {
        await cliRegistry?.stop(true);
        await grpc.close();
      }
    },
  };
}
