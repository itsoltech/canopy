import { isSqlite, databaseNow } from "../store/storage-sql.ts";
import { create } from "@bufbuild/protobuf";
import { timestampFromMs, timestampMs } from "@bufbuild/protobuf/wkt";
import { connectors, ImportRootSchema, Provider, ui, type ImportScan } from "@canopy/contracts";
import { IMPORT_DIRECTORIES_CAPABILITY, importAgentClis } from "@canopy/domain/import-look";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { queryFamily } from "../diagnostics/query-context.ts";
import type { GatewayCore } from "../core/core.ts";
import { coreState, InvalidError, UnavailableError } from "../core/core-context.ts";
import { coreForPickers } from "../core/core-models.ts";
import { coreWorkerQuery } from "../core/core-mentions.ts";
import { coreConfigsChanged, coreWorkers } from "../core/core-providers.ts";
import {
  byActivity,
  candidate,
  candidateStatus,
  selectable,
  estimatedBytes,
  groups,
  matches,
  type CandidateContext,
  sourceIdentity,
  type WorkspaceRow,
} from "./candidates.ts";
import { importDirectoryPaths, claudeSourceDirectories, duplicateClaudeSessions } from "./directories.ts";
import { CLI_IMPORT_LIBRARY, libraryCandidates, type LibraryContext } from "./library.ts";
import { t3Accounts } from "./t3-account-receipts.ts";
import { t3WorktreeScopes } from "./t3-worktree-settings.ts";
import { t3Workspaces } from "./t3-settings.ts";
import { liveLibraryItems } from "./library-store.ts";
import { ImportRunner } from "./runner.ts";
import { ImportRuns } from "./runs.ts";
import { knownSources } from "./store.ts";

/** Capability of workers that can scan and read CLI homes (docs/import.md). */
export const CLI_IMPORT = "cli_import_v1";

const SCAN_TTL_MS = 30 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_SCANS = 8;
const SCAN_TIMEOUT_MS = 120_000;

export interface StoredScan {
  readonly id: string;
  readonly workerId: string;
  readonly at: number;
  readonly scan: ImportScan;
}

/**
 * Settings → Import on the gateway (docs/import.md): scans run on the owner's own workers of this computer; results
 * live in memory for 30 minutes and are listed with filters, directory groups and suggested projects.
 */
export class CliImports {
  readonly #core: GatewayCore;
  readonly #scans = new Map<string, StoredScan>();
  readonly runner: ImportRunner;
  readonly runs: ImportRuns;

  constructor(core: GatewayCore) {
    this.#core = core;
    this.runner = new ImportRunner(core, (use) => this.sql(use));
    this.runs = new ImportRuns(this, this.runner, () => this.#userId);
  }

  get core(): GatewayCore {
    return this.#core;
  }

  get #userId(): string {
    return this.#core[coreState].options.userId;
  }

  sql<A, E>(use: (sql: SqlClient.SqlClient) => Effect.Effect<A, E>): Promise<A> {
    return this.#core[coreState].actions.run(
      Effect.flatMap(SqlClient.SqlClient, use).pipe(queryFamily("imports.store")),
    );
  }

  /** The owner's worker on this computer that can import; otherwise an error the page shows as it is. */
  async worker(workerId: string): Promise<ui.Worker> {
    const userId = this.#userId;

    if (!UUID.test(workerId)) throw new InvalidError("Worker not found");

    // Only the owner's own workers: a shared worker reads someone else's CLI homes.
    const owned = await this.sql(
      (sql) => sql`SELECT 1 FROM workers WHERE id = ${workerId} AND owner_user_id = ${userId}
                     AND archived_at IS NULL AND revoked_at IS NULL`,
    );

    const worker = owned.length > 0 ? (await coreWorkers(this.#core)).find((w) => w.id === workerId) : undefined;

    if (!worker) throw new InvalidError("Worker not found");

    if (!worker.online) throw new UnavailableError(`${worker.name} is offline. Start it, then scan again.`);
    const connection = this.#core.link.connections.get(workerId);

    if (!connection?.hello.capabilities.includes(CLI_IMPORT))
      throw new UnavailableError(`Update the worker on ${worker.name} to import its data.`);

    return worker;
  }

  async scan(request: ui.ScanImportRequest): Promise<ui.ScanImportResponse> {
    const worker = await this.worker(request.workerId);

    let version = worker.configVersion;

    if (request.directories) {
      if (!worker.customImportDirectories)
        throw new UnavailableError("Update this worker to add Claude configuration directories.");
      const paths = importDirectoryPaths(request.directories.claudeConfigDirs, worker.os);
      const expected = request.directories.expectedConfigVersion;

      const [updated] = await this.sql(
        (sql) => sql<{ version: string }>`
        UPDATE worker_configs AS c SET config = ${isSqlite(sql) ? sql`json_set(c.config,'$.importClaudeConfigDirs',json(${JSON.stringify(paths)}))` : sql`jsonb_set(c.config,'{importClaudeConfigDirs}',${JSON.stringify(paths)}::jsonb)`},
          version = c.version + 1, updated_at = ${databaseNow(sql)}, updated_by = ${this.#userId}
        WHERE c.worker_id = ${worker.id} AND c.version = ${expected}
          AND EXISTS (SELECT 1 FROM workers w WHERE w.id = c.worker_id AND w.owner_user_id = ${this.#userId}
            AND w.revoked_at IS NULL AND w.archived_at IS NULL)
        RETURNING CAST(version AS text) AS version`,
      );

      if (!updated) throw new InvalidError("The worker configuration changed. Review the directories and scan again.");
      version = BigInt(updated.version);
      await coreConfigsChanged(this.#core, [worker.id]);
    }

    const connection = this.#core.link.connections.get(worker.id);
    const customDirectories = connection?.hello.capabilities.includes(IMPORT_DIRECTORIES_CAPABILITY);

    if (request.directories && !customDirectories)
      throw new UnavailableError("The worker connection changed. Reconnect the updated worker and scan again.");

    const result = await coreWorkerQuery(
      this.#core,
      worker.id,
      {
        case: "scanImportSources",
        value: {
          agentClis: [...importAgentClis],
          ...(customDirectories && version > 0n && { configVersion: version }),
        },
      },
      SCAN_TIMEOUT_MS,
    );

    if (!result.importScan) throw new UnavailableError("The worker did not return a scan");
    restoreSharedSkillRoots(result.importScan);
    const sources = overview(result.importScan);

    if (!customDirectories)
      for (const path of worker.importClaudeConfigDirs)
        if (!sources.some((source) => source.agentCli === "claude" && source.rootPath === path))
          sources.push(
            create(ui.ImportOverviewSchema, {
              agentCli: "claude",
              rootPath: path,
              problem: "Update this worker to scan this directory.",
            }),
          );

    const id = crypto.randomUUID();
    this.#prune();
    this.#scans.set(id, { id, workerId: worker.id, at: Date.now(), scan: result.importScan });

    return create(ui.ScanImportResponseSchema, {
      scanId: id,
      workerConfigVersion: version,
      workerId: worker.id,
      overview: sources,
      truncated: result.importScan.truncated,
      scannedAt: timestampFromMs(Date.now()),
      skipped: result.importScan.skipped,
      projects: result.importScan.projects,
    });
  }

  /** An import is still writing this thread (or adopting its CLI session). */
  async importing(threadId: string): Promise<boolean> {
    const rows = await this.sql(
      (sql) => sql<{ id: string }>`
        SELECT id FROM import_items WHERE thread_id = ${threadId} AND status IN ('pending', 'importing') LIMIT 1`,
    );

    return rows.length > 0;
  }

  /** A scan of this owner's worker, still in memory. */
  stored(scanId: string): StoredScan {
    const stored = this.#scans.get(scanId);

    if (!stored || Date.now() - stored.at > SCAN_TTL_MS) throw new InvalidError("The scan expired. Scan again.");

    return stored;
  }

  async listCandidates(request: ui.ListImportCandidatesRequest): Promise<ui.ListImportCandidatesResponse> {
    const stored = this.stored(request.scanId);
    // Ownership is checked again: the worker may have been removed or given away since the scan.
    const worker = await this.worker(stored.workerId);
    const context = await this.context(worker, stored.scan);
    const matching = stored.scan.threads.filter((s) => matches(s, request.filter)).sort(byActivity);
    const limit = Math.min(request.limit || 200, 1000);
    const importable = matching.filter((s) => selectable(candidateStatus(s, context)));

    const directories = claudeSourceDirectories(stored.scan);

    return create(ui.ListImportCandidatesResponseSchema, {
      candidates: matching
        .slice(request.offset, request.offset + limit)
        .map((s) => candidate(s, context, directories.get(s.rootId))),
      total: matching.length,
      totalBytes: matching.reduce((sum, s) => sum + s.bytes, 0n),
      groups: groups(matching, context),
      estimatedBytes: estimatedBytes(matching),
      importable: importable.length,
      importableEstimatedBytes: estimatedBytes(importable),
    });
  }

  /** Settings and library of the scan, compared with Canopy (docs/import.md, "Ustawienia i biblioteka"). */
  async listLibrary(request: ui.ListImportLibraryRequest): Promise<ui.ListImportLibraryResponse> {
    const stored = this.stored(request.scanId);
    const context = await this.libraryContext(stored);

    const candidates = libraryCandidates(stored.scan.library, context);
    const directories = claudeSourceDirectories(stored.scan);
    const byKey = new Map(stored.scan.library.map((item) => [item.sourceKey, item.rootId]));

    for (const item of candidates) item.sourceDirectory = directories.get(byKey.get(item.key) ?? "") ?? "";

    return create(ui.ListImportLibraryResponseSchema, { items: candidates });
  }

  async libraryContext(stored: StoredScan): Promise<LibraryContext> {
    const worker = await this.worker(stored.workerId);

    if (!this.#core.link.connections.get(worker.id)?.hello.capabilities.includes(CLI_IMPORT_LIBRARY))
      throw new UnavailableError(`Update the worker on ${worker.name} to import its settings.`);

    const [settings, catalogs, environment, live, accounts, t3Data] = await Promise.all([
      this.#core.settings(),
      this.#core.listModels(create(ui.ListModelsRequestSchema, { workerId: worker.id, unfiltered: true })),
      this.#core.environment.snapshot(),
      this.sql((sql) => liveLibraryItems(sql, this.#userId, worker.id)),
      this.#core.connectors.list(create(connectors.ListConnectorsRequestSchema, {})),
      stored.scan.library.some((i) => i.agentCli === "t3")
        ? this.sql((sql) =>
            Effect.all({
              accounts: t3Accounts(sql, this.#userId, worker.id),
              workspaces: t3Workspaces(sql, this.#userId, worker.id),
              worktrees: t3WorktreeScopes(sql, this.#userId, worker.id),
            }),
          )
        : undefined,
    ]);

    // The worker's own instance (native profile) per provider.
    const native = (catalogs[0]?.profiles ?? []).filter((p) => !p.profileId || p.profileId === "native");

    return {
      ...(t3Data && {
        t3: { worker, settings, profiles: (await coreForPickers(this.#core, catalogs))[0]?.profiles ?? [], ...t3Data },
      }),
      workerName: worker.name,
      defaults: settings.user?.threadDefaults ?? create(ui.ThreadDefaultsSchema),
      catalogs: new Map(native.map((p) => [p.provider, p.models])),
      documents: environment.documents,
      skills: environment.skills,
      marketplaces: environment.marketplaces,
      connectors: accounts.accounts,
      live,
    };
  }

  async context(worker: ui.Worker, scan: ImportScan): Promise<CandidateContext> {
    const userId = this.#userId;
    const workerId = worker.id;

    const [workspaces, threads, imports] = await this.sql((sql) =>
      Effect.all([
        sql<WorkspaceRow>`
          SELECT pw.id, pw.project_id, p.name AS project_name, pw.root_path
            FROM project_workspaces pw JOIN projects p ON p.id = pw.project_id
           WHERE pw.worker_id = ${workerId} AND p.owner_user_id = ${userId}
             AND p.archived_at IS NULL AND pw.archived_at IS NULL AND p.kind <> 'scratch'`,
        sql<{ id: string; provider: string; provider_profile_id: string | null; provider_thread_id: string }>`
          SELECT id, provider, provider_profile_id, provider_thread_id FROM threads
           WHERE worker_id = ${workerId} AND owner_user_id = ${userId}
             AND provider_thread_id IS NOT NULL AND deleted_at IS NULL`,
        knownSources(sql, userId, workerId),
      ]),
    );

    const agents = new Map(
      worker.providerInstances.filter((p) => p.harness === Provider.ACP).map((p) => [p.id, p.agentId]),
    );

    const nativeThreads = new Map<string, string>();

    const importedClaudeThreads = new Set(
      imports.filter((i) => i.agent_cli === "claude").map((i) => `${i.thread_id}:${i.native_id}`),
    );

    for (const t of threads) {
      const cli = t.provider === "acp" ? agents.get(t.provider_profile_id ?? "") : t.provider;

      // Imported Claude copies have a known source root. A different account can have the same session ID.
      if (cli === "claude" && importedClaudeThreads.has(`${t.id}:${t.provider_thread_id}`)) continue;

      if (cli) nativeThreads.set(`${cli}:${t.provider_thread_id}`, t.id);
    }

    return {
      os: worker.os,
      projects: new Map(scan.projects.filter((p) => p.directory).map((p) => [p.directory, p])),
      workspaces,
      imports: new Map(imports.map((i) => [sourceIdentity(i.root_id, i.agent_cli, i.native_id), i])),
      nativeThreads,
      duplicateClaudeSessions: duplicateClaudeSessions(scan, imports),
    };
  }

  #prune(): void {
    for (const [id, stored] of this.#scans) if (Date.now() - stored.at > SCAN_TTL_MS) this.#scans.delete(id);

    while (this.#scans.size >= MAX_SCANS) this.#scans.delete(this.#scans.keys().next().value!);
  }
}

/** Older workers signed shared skills as Codex items and omitted only that skill root from their root list. */
function restoreSharedSkillRoots(scan: ImportScan): void {
  const listed = new Set(scan.roots.map((root) => root.id));
  const missing = new Set<string>();

  for (const item of scan.library) {
    if (item.agentCli !== "codex" || item.kind !== "skill" || !item.rootId || listed.has(item.rootId)) continue;
    item.sharedSkills = true;
    missing.add(item.rootId);
  }

  for (const id of missing) scan.roots.push(create(ImportRootSchema, { id, agentCli: "codex", path: "~/.agents" }));
}

function overview(scan: ImportScan): ui.ImportOverview[] {
  return scan.roots.map((root) => {
    const threads = scan.threads.filter((t) => t.rootId === root.id && root.id && !t.subagent);
    const times = threads.flatMap((t) => (t.updatedAt ? [timestampMs(t.updatedAt)] : []));

    return create(ui.ImportOverviewSchema, {
      agentCli: root.agentCli,
      threads: threads.length,
      bytes: threads.reduce((sum, t) => sum + t.bytes, 0n),
      ...(times.length > 0 && {
        oldest: timestampFromMs(Math.min(...times)),
        newest: timestampFromMs(Math.max(...times)),
      }),
      directories: new Set(threads.map((t) => t.cwd)).size,
      rootPath: root.path,
      cliVersion: root.cliVersion,
      problem: root.problem,
      library: scan.library.filter((i) => i.rootId === root.id && root.id).length,
    });
  });
}
