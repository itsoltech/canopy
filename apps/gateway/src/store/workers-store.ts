import { databaseNow, isSqlite, secondsFromNow } from "./storage-sql.ts";
import { createHash } from "node:crypto";
import { create, fromJson, type JsonValue } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { ConfigAppliedSchema, Provider, ui, type Hello } from "@canopy/contracts";
import { Effect } from "effect";
import {
  ACP_CLI_UPDATES_CAPABILITY,
  ACP_STEER_CAPABILITY,
  ACP_THREADS_CAPABILITY,
  AGENT_TOOL_ATTACHMENTS_CAPABILITY,
  QUESTION_ATTACHMENTS_CAPABILITY,
  CLONE_PROGRESS_CAPABILITY,
  FINISH_CHECK_CAPABILITY,
  DOCKER_POOL_CAPABILITY,
  CLAUDE_LIVE_PERMISSIONS_CAPABILITY,
  REMOTE_DEVICE_CAPABILITY,
  DESKTOP_LOCKED_USE_CAPABILITY,
  LOCAL_AUTOMATION_COMPLETION_CAPABILITY,
  THREAD_FILE_REVEAL_CAPABILITY,
  THREAD_PROVIDER_SWITCH_CAPABILITY,
  WORKSPACE_COPY_CAPABILITY,
  workerLinkCompatible,
} from "@canopy/domain/release/protocol";
import type { SqlClient } from "effect/sql";
import { one, type Fx } from "./errors.ts";
import { queryFamily } from "../diagnostics/query-context.ts";

export interface WorkerStore {
  // users
  ensureUser(email: string, displayName: string): Fx<string>;
  // workers
  authenticateWorker(credential: string): Fx<string | undefined>;
  addWorker(input: { name: string; ownerUserId: string }): Fx<{ workerId: string; credential: string }>;
  workerConnected(workerId: string, instanceId: string, hello: Hello): Fx<bigint>;
  workerSeen(workerId: string, epoch: bigint): Fx<void>;
  workerDisconnected(workerId: string, epoch: bigint): Fx<void>;
  journalCursors(workerId: string, journalId: string): Fx<{ threadId: string; lastSeq: bigint }[]>;
  closedWorkerThreads(workerId: string): Fx<string[]>;
  listWorkers(online: ReadonlySet<string>, ownerUserId?: string): Fx<ui.Worker[]>;
  /** Strict ownership: the worker is this user's own, not a platform-wide or shared one. */
  ownsWorker(workerId: string, ownerUserId: string): Fx<boolean>;
}

interface WorkerListRow {
  id: string;
  owned: boolean;
  name: string;
  os: string;
  version: string;
  capabilities: {
    hostname?: string;
    homeDirectory?: string;
    worktreesRoot?: string;
    projectSources?: boolean;
    cloneProgress?: boolean;
    workspaceCopy?: boolean;
    cliImport?: boolean;
    branchSwitch?: boolean;
    gitStatus?: boolean;
    branchStash?: boolean;
    workspaceBranchSwitch?: boolean;
    desktopBundled?: boolean;
    fileReveal?: boolean;
    fullAccess?: boolean;
    acpAgents?: boolean;
    acpSteer?: boolean;
    claudeLivePermissions?: boolean;
  };
  last_seen_at: Date | null;
  revoked_at: Date | null;
  profile_names: Record<string, string>;
  config_version: string | null;
  import_claude_config_dirs: string[] | null;
  applied_version: string | null;
  apply_report: JsonValue | null;
}

function listedWorker(r: WorkerListRow, online: ReadonlySet<string>) {
  const report = r.apply_report
    ? fromJson(ConfigAppliedSchema, r.apply_report, { ignoreUnknownFields: true })
    : undefined;

  // Names the user gave: the configuration knows them before the worker reports (older workers never do).
  for (const profile of report?.profiles ?? []) profile.displayName ||= r.profile_names[profile.id] ?? "";

  return create(ui.WorkerSchema, {
    id: r.id,
    owned: r.owned,
    name: r.name,
    online: !r.revoked_at && online.has(r.id),
    ...(r.revoked_at && { revokedAt: timestampFromDate(new Date(r.revoked_at)) }),
    hostname: r.capabilities?.hostname ?? "",
    os: r.os,
    version: r.version,
    providers: report?.providers ?? [],
    profiles: report?.profiles ?? [],
    homeDirectory: r.capabilities?.homeDirectory ?? "",
    worktrees: Boolean(r.capabilities?.worktreesRoot),
    worktreesRoot: r.capabilities?.worktreesRoot ?? "",
    projectSources: r.capabilities?.projectSources === true,
    cloneProgress: r.capabilities?.cloneProgress === true,
    workspaceCopy: r.capabilities?.workspaceCopy === true,
    cliImport: r.capabilities?.cliImport === true,
    branchSwitch: r.capabilities?.branchSwitch === true,
    gitStatus: r.capabilities?.gitStatus === true,
    branchStash: r.capabilities?.branchStash === true,
    workspaceBranchSwitch: r.capabilities?.workspaceBranchSwitch === true,
    desktopBundled: r.capabilities?.desktopBundled === true,
    fileReveal: r.capabilities?.fileReveal === true,
    fullAccess: r.capabilities?.fullAccess === true,
    acpAgents: r.capabilities?.acpAgents === true,
    acpSteer: r.capabilities?.acpSteer === true,
    claudeLivePermissions: r.capabilities?.claudeLivePermissions === true,
    importClaudeConfigDirs: r.owned ? (r.import_claude_config_dirs ?? []) : [],
    configVersion: r.config_version ? BigInt(r.config_version) : 0n,
    appliedVersion: r.applied_version ? BigInt(r.applied_version) : 0n,
    configIssues: report?.issues ?? [],
    ...(r.last_seen_at && { lastSeenAt: timestampFromDate(new Date(r.last_seen_at)) }),
  });
}

// A WorkerLink heartbeat is sent every 15 seconds.
const BOT_LINK_PRESENCE_SECONDS = 45;

function registerConnection(sql: SqlClient.SqlClient, workerId: string, instanceId: string, hello: Hello) {
  const journal = hello.capabilities.includes("bot_harness_v1") ? hello.journalId || null : null;

  const pending = journal
    ? Object.fromEntries(hello.threads.map(({ threadId, lastSeq }) => [threadId, lastSeq.toString()]))
    : {};

  return sql<{ epoch: string }>`
    INSERT INTO worker_connections(worker_id,instance_id,epoch,bot_journal_id,bot_journal_pending,bot_presence_until)
    VALUES (${workerId},${instanceId},1,${journal},${JSON.stringify(pending)},
      CASE WHEN ${!!journal} THEN ${secondsFromNow(sql, BOT_LINK_PRESENCE_SECONDS)} END)
    ON CONFLICT (worker_id) DO UPDATE SET instance_id=excluded.instance_id, epoch=worker_connections.epoch+1,
      connected_at=${databaseNow(sql)}, bot_journal_id=excluded.bot_journal_id, bot_journal_pending=excluded.bot_journal_pending,
      bot_presence_until=excluded.bot_presence_until RETURNING CAST(epoch AS TEXT) AS epoch`.pipe(
    Effect.map((rows) => BigInt(rows[0]!.epoch)),
  );
}

const workerConnected = (sql: SqlClient.SqlClient, workerId: string, instanceId: string, hello: Hello) =>
  sql.withTransaction(
    Effect.gen(function* () {
      const capabilities = JSON.stringify({
        hostname: hello.host?.hostname ?? "",
        providers: hello.providers.map((p) => ({
          provider: Provider[p.provider],
          available: p.available,
          version: p.version,
        })),
        // Where the worker keeps attachments (paths in the platform note); empty = it cannot take them.
        attachmentsRoot: hello.attachmentsRoot,
        finishCheck: hello.capabilities.includes(FINISH_CHECK_CAPABILITY),
        questionAttachments: hello.capabilities.includes(QUESTION_ATTACHMENTS_CAPABILITY),
        agentToolAttachments: hello.capabilities.includes(AGENT_TOOL_ATTACHMENTS_CAPABILITY),
        remoteDevice: hello.capabilities.includes(REMOTE_DEVICE_CAPABILITY),
        lockedUseSupported:
          hello.host?.os === "darwin" &&
          hello.capabilities.includes(DESKTOP_LOCKED_USE_CAPABILITY) &&
          hello.capabilities.includes(LOCAL_AUTOMATION_COMPLETION_CAPABILITY),
        scratchRoot: hello.scratchRoot,
        homeDirectory: hello.homeDirectory,
        // Git worktrees (docs/worktrees.md): empty = the worker cannot make them.
        worktreesRoot: hello.capabilities.includes("worktrees") ? hello.worktreesRoot : "",
        // New project directories and clones (InitRepository, CloneRepository).
        projectSources: hello.capabilities.includes("project_sources"),
        cloneProgress: hello.capabilities.includes(CLONE_PROGRESS_CAPABILITY),
        dockerPool: hello.capabilities.includes(DOCKER_POOL_CAPABILITY),
        workspaceCopy: hello.capabilities.includes(WORKSPACE_COPY_CAPABILITY),
        // Threads, settings and libraries of the device's CLIs (docs/import.md).
        cliImport: hello.capabilities.includes("cli_import_v1"),
        branchSwitch: hello.capabilities.includes("git_branch_switch_v1"),
        gitStatus: hello.capabilities.includes("git_status_v1"),
        branchStash: hello.capabilities.includes("git_branch_stash_v1"),
        workspaceBranchSwitch: hello.capabilities.includes("workspace_branch_switch_v1"),
        diagnosticsV1: hello.capabilities.includes("diagnostics_v1"),
        workerDiagnosticsV1: hello.capabilities.includes("worker_diagnostics_v1"),
        // The desktop app's own local-mode worker: it updates with the app (docs/updates.md).
        desktopBundled: hello.capabilities.includes("desktop_bundled"),
        threadProviderSwitch: hello.capabilities.includes(THREAD_PROVIDER_SWITCH_CAPABILITY),
        fileReveal: hello.capabilities.includes(THREAD_FILE_REVEAL_CAPABILITY),
        fullAccess: hello.capabilities.includes("full_access"),
        acpAgents: hello.capabilities.includes(ACP_THREADS_CAPABILITY),
        acpSteer: hello.capabilities.includes(ACP_STEER_CAPABILITY),
        acpCliUpdates: hello.capabilities.includes(ACP_CLI_UPDATES_CAPABILITY),
        claudeLivePermissions: hello.capabilities.includes(CLAUDE_LIVE_PERMISSIONS_CAPABILITY),
      });

      yield* sql`
                UPDATE workers SET os = ${hello.host?.os ?? ""}, arch = ${hello.host?.arch ?? ""}, version = ${hello.host?.workerVersion ?? ""},
                                   capabilities = ${isSqlite(sql) ? sql`json_patch(capabilities,${capabilities})` : sql`capabilities || ${capabilities}::jsonb`},
                                   last_seen_at = ${databaseNow(sql)}
                 WHERE id = ${workerId}`;

      // A healthy WorkerLink on the commanded version also proves restart success when the result report was lost.
      if (hello.host?.workerVersion && workerLinkCompatible(hello.minWorkerLinkProtocol, hello.workerLinkProtocol)) {
        yield* sql`UPDATE workers SET capabilities = ${
          isSqlite(sql)
            ? sql`json_set(capabilities,'$.update.state','succeeded','$.update.reason','')`
            : sql`jsonb_set(capabilities, '{update}', capabilities->'update' || '{"state":"succeeded","reason":""}'::jsonb)`
        }
            WHERE id = ${workerId} AND capabilities->'update'->>'state' = 'restarting'
              AND capabilities->'updateCommand'->>'version' = ${hello.host?.workerVersion ?? ""}
              AND capabilities->'update'->>'targetVersion' = ${hello.host?.workerVersion ?? ""}`;
      }

      return yield* registerConnection(sql, workerId, instanceId, hello);
    }),
  );

export function workerStore(sql: SqlClient.SqlClient): WorkerStore {
  return {
    ensureUser: (email, displayName) =>
      Effect.gen(function* () {
        const rows = yield* sql<{ id: string }>`
                INSERT INTO users (id, email, display_name, role) VALUES (${Bun.randomUUIDv7()}, ${email}, ${displayName}, 'admin')
                ON CONFLICT (email) DO UPDATE SET display_name = users.display_name RETURNING id`;

        return (yield* one(rows, "user")).id;
      }),

    authenticateWorker: (credential) =>
      sql<{
        id: string;
      }>`SELECT id FROM workers WHERE credential_hash = ${hash(credential)} AND revoked_at IS NULL AND archived_at IS NULL`.pipe(
        Effect.map((rows) => rows[0]?.id),
      ),

    addWorker: ({ name, ownerUserId }) =>
      Effect.gen(function* () {
        const workerId = Bun.randomUUIDv7();
        const credential = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
        yield* sql`INSERT INTO workers (id, owner_user_id, name, credential_hash) VALUES (${workerId}, ${ownerUserId}, ${name}, ${hash(credential)})`;

        return { workerId, credential };
      }),

    workerConnected: (workerId, instanceId, hello) => workerConnected(sql, workerId, instanceId, hello),

    workerSeen: (workerId, epoch) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`UPDATE workers SET last_seen_at=${databaseNow(sql)}
          WHERE id=${workerId} AND EXISTS(SELECT 1 FROM worker_connections WHERE worker_id=${workerId} AND epoch=${epoch})`;
          yield* sql`UPDATE worker_connections SET bot_presence_until=${secondsFromNow(sql, BOT_LINK_PRESENCE_SECONDS)}
          WHERE worker_id=${workerId} AND epoch=${epoch} AND bot_presence_until IS NOT NULL`;
        }),
      ),

    workerDisconnected: (workerId, epoch) =>
      sql`UPDATE worker_connections SET bot_presence_until=NULL, bot_journal_pending='{}'
        WHERE worker_id=${workerId} AND epoch=${epoch} AND bot_presence_until IS NOT NULL`.pipe(Effect.asVoid),

    journalCursors: (workerId, journalId) =>
      sql<{ thread_id: string; acked_seq: string }>`
              SELECT thread_id, CAST(acked_seq AS TEXT) AS acked_seq FROM worker_journal_cursors WHERE worker_id = ${workerId} AND journal_id = ${journalId}`.pipe(
        Effect.map((rows) => rows.map((r) => ({ threadId: r.thread_id, lastSeq: BigInt(r.acked_seq) }))),
      ),

    closedWorkerThreads: (workerId) =>
      sql<{ id: string }>`SELECT id FROM threads WHERE worker_id=${workerId}
        AND (archived_at IS NOT NULL OR deleted_at IS NOT NULL)`.pipe(Effect.map((rows) => rows.map((row) => row.id))),

    listWorkers: (online, ownerUserId) =>
      Effect.gen(function* () {
        const rows = yield* sql<WorkerListRow>`
                SELECT w.id, w.name, w.os, w.version, COALESCE(w.owner_user_id = ${ownerUserId ?? null}, false) AS owned,
                       ${isSqlite(sql) ? sql`json_object` : sql`jsonb_build_object`}('hostname',w.capabilities->'hostname','homeDirectory',w.capabilities->'homeDirectory',
                         'worktreesRoot',w.capabilities->'worktreesRoot','projectSources',w.capabilities->'projectSources',
                         'workspaceCopy',w.capabilities->'workspaceCopy',
                         'cloneProgress',w.capabilities->'cloneProgress',
                         'cliImport',w.capabilities->'cliImport','branchSwitch',w.capabilities->'branchSwitch',
                         'gitStatus',w.capabilities->'gitStatus',
                         'branchStash',w.capabilities->'branchStash','workspaceBranchSwitch',w.capabilities->'workspaceBranchSwitch',
                         'desktopBundled',w.capabilities->'desktopBundled',
                         'fileReveal',w.capabilities->'fileReveal',
                         'fullAccess',w.capabilities->'fullAccess',
                         'acpAgents',w.capabilities->'acpAgents',
                         'acpSteer',w.capabilities->'acpSteer',
                         'claudeLivePermissions',w.capabilities->'claudeLivePermissions') AS capabilities, w.last_seen_at, w.revoked_at,
                       coalesce(c.profile_names,'{}') AS profile_names,
                       c.config->'importClaudeConfigDirs' AS import_claude_config_dirs,
                       CAST(c.version AS TEXT) AS config_version, CAST(c.applied_version AS TEXT) AS applied_version, c.apply_report
                  FROM workers w LEFT JOIN worker_configs c ON c.worker_id = w.id
                 WHERE w.archived_at IS NULL
                   ${ownerUserId === undefined ? sql`` : sql`AND (w.owner_user_id IS NULL OR w.owner_user_id=${ownerUserId})`}
                 ORDER BY w.name`;

        return rows.map((r) =>
          listedWorker(
            isSqlite(sql)
              ? {
                  ...r,
                  owned: Boolean(r.owned),
                  capabilities: JSON.parse(String(r.capabilities)),
                  profile_names: JSON.parse(String(r.profile_names)),
                  apply_report: r.apply_report && JSON.parse(String(r.apply_report)),
                  import_claude_config_dirs:
                    r.import_claude_config_dirs && JSON.parse(String(r.import_claude_config_dirs)),
                }
              : r,
            online,
          ),
        );
      }).pipe(queryFamily("workers.read")),

    ownsWorker: (workerId, ownerUserId) =>
      sql<{ id: string }>`SELECT id FROM workers WHERE id = ${workerId} AND owner_user_id = ${ownerUserId}
          AND archived_at IS NULL AND revoked_at IS NULL`.pipe(
        Effect.map((rows) => rows.length > 0),
        queryFamily("workers.read"),
      ),
  };
}

function hash(credential: string): string {
  return createHash("sha256").update(credential).digest("hex");
}
