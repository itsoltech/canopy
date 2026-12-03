import { backgroundFailure } from "../background-failure.ts";
import { detachDatabaseScope, runDatabase } from "../database-runner.ts";
import { isSqlite } from "../store/storage-sql.ts";
import { parsePiAcpVersion, reachedAcpVersion } from "@canopy/domain/acp-agent-versions";
import { create, toJson } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import {
  CliInstallMethod,
  CliToolsReportSchema,
  Provider,
  ui,
  type CliInstallProgress,
  type CliToolsReport,
} from "@canopy/contracts";
import { ACP_CLI_UPDATES_CAPABILITY, CLI_INSTALL_UPGRADE_ONLY_CAPABILITY } from "@canopy/domain/release/protocol";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { WorkerConnection, WorkerLink } from "../worker-link/index.ts";
import { queryFamily, queryRpc } from "../diagnostics/query-context.ts";
import { CLI_CACHE_MS, CliLatestSource, KEYS, SEMVER, keyOf, type CliLatestOptions } from "./cli-latest.ts";
import type { CoreRuntime } from "./core.ts";
import { CliUpdateChecks } from "./cli-update-checks.ts";

export { CLI_CACHE_MS, CLI_LATEST_SOURCES, CliLatestSource, type CliLatestOptions } from "./cli-latest.ts";

import {
  cliLatest,
  cliView,
  cachedCli,
  canInstallCli,
  newer,
  LABELS,
  managedBy,
  validAcpToolVersion,
} from "./cli-view.ts";
import { cliReportRows, configuredTools, runningTurns } from "./cli-report-rows.ts";

const LOG_LINES = 200;

export interface CliToolsOptions {
  readonly runtime: Pick<CoreRuntime, "runPromise">;
  readonly userId: string;
  readonly link: WorkerLink;
  readonly latest?: CliLatestOptions;
  /** Reports one worker's CLI status or a completed fleet-wide check. */
  readonly changed: (workerId?: string) => Promise<void>;
  readonly log: (message: string) => void;
}

export class CliTools {
  readonly checks: CliUpdateChecks;
  readonly latest: CliLatestSource;
  readonly #options: CliToolsOptions;
  readonly #liveReports = new WeakMap<WorkerConnection, CliToolsReport>();
  /** An older attempt can still flush progress after the next one starts. */
  readonly #logs = new Map<string, Map<string, string[]>>();
  #timer: ReturnType<typeof setInterval> | undefined;

  constructor(options: CliToolsOptions) {
    this.#options = options;
    this.latest = new CliLatestSource(options.latest);
    this.checks = new CliUpdateChecks(options.runtime, options.userId, options.latest);
  }

  /** Polls each worker's durable schedule; registry requests never hold up the worker link. */
  start(): Promise<void> {
    const run = () =>
      detachDatabaseScope(() =>
        this.checks
          .tick()
          .then(() => this.#options.changed())
          .catch(backgroundFailure("Could not refresh CLI tool status", this.#options.log)),
      );

    const first = run();
    this.#timer ??= setInterval(run, Math.min(this.#options.latest?.cacheMs ?? CLI_CACHE_MS, 60_000));
    this.#timer.unref?.();

    return first;
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
  }

  #run<A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>): Promise<A> {
    return runDatabase(this.#options.runtime, effect.pipe(queryFamily("workers.store"), queryRpc));
  }

  /** A worker's report (CliToolsReport) replaces the previous one. */
  async report(connection: WorkerConnection, report: CliToolsReport): Promise<void> {
    const { workerId, registrationEpoch } = connection;

    if (!connection.isOpen || registrationEpoch === undefined) return;
    report = {
      ...report,
      tools: report.tools.filter((tool) =>
        tool.provider === Provider.ACP
          ? connection.hello.capabilities.includes(ACP_CLI_UPDATES_CAPABILITY) && connection.acceptsAcpCli(tool.toolId)
          : !tool.toolId,
      ),
    };
    const json = JSON.stringify(toJson(CliToolsReportSchema, report));
    await this.#run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE workers SET capabilities = ${isSqlite(sql) ? sql`json_set(capabilities,'$.cliTools',json(${json}))` : sql`capabilities || jsonb_build_object('cliTools', ${json}::jsonb)`}
          WHERE id = ${workerId} AND EXISTS (
            SELECT 1 FROM worker_connections WHERE worker_id = ${workerId} AND epoch = ${registrationEpoch}
          )`;
      }),
    );
    this.#liveReports.set(connection, report);

    // A registry may take 15 seconds to time out. The same link carries turns, approvals and command replies.
    void detachDatabaseScope(() =>
      this.checks
        .tick(workerId)
        .then(() => this.#options.changed(workerId))
        .catch(backgroundFailure("Could not refresh CLI tool status", this.#options.log)),
    );
    await this.#options.changed(workerId);
  }

  async progress(connection: WorkerConnection, progress: CliInstallProgress): Promise<void> {
    if (!connection.isOpen || this.#options.link.connections.get(connection.workerId) !== connection) return;

    if (
      progress.provider === Provider.ACP
        ? !connection.hello.capabilities.includes(ACP_CLI_UPDATES_CAPABILITY) ||
          !connection.acceptsAcpCli(progress.toolId)
        : progress.toolId
    )
      return;
    const key = `${connection.workerId}/${progress.provider}/${progress.toolId}`;
    const attempts = this.#logs.get(key) ?? new Map<string, string[]>();
    const lines = [...(attempts.get(progress.installId) ?? []), ...progress.lines];
    attempts.set(progress.installId, lines.slice(-LOG_LINES));

    if (attempts.size > 2) attempts.delete(attempts.keys().next().value!);
    this.#logs.set(key, attempts);

    return this.#options.changed(connection.workerId);
  }

  #rows(ids: readonly string[]) {
    return this.#run(cliReportRows(this.#options.userId, ids));
  }

  /** Worker.cli_tools and Worker.arch for the owner's view. */
  async decorate(workers: ui.Worker[]): Promise<void> {
    await this.checks.decorate(workers);
    const rows = await this.#rows(workers.map((w) => w.id));

    for (const worker of workers) {
      const row = rows.get(worker.id);

      if (!row) continue;
      const connection = this.#options.link.connections.get(worker.id);
      const capable = Boolean(connection?.isOpen && connection.hello.capabilities.includes("cli_install"));
      const live = connection?.isOpen ? this.#liveReports.get(connection) : undefined;
      const report = live ?? row.report;

      if (!report) continue;
      worker.arch = report.arch;
      const keyed = connection?.hello.capabilities.includes(ACP_CLI_UPDATES_CAPABILITY);

      const upgradeOnlySupported =
        capable && connection?.hello.capabilities.includes(CLI_INSTALL_UPGRADE_ONLY_CAPABILITY) === true;

      worker.cliTools = configuredTools(row, report)
        .filter((tool) => tool.provider !== Provider.ACP || !connection?.isOpen || keyed)
        .map((tool) =>
          cliView(
            worker,
            row,
            live ? tool : cachedCli(tool),
            capable &&
              ((tool.provider !== Provider.ACP && tool.provider !== Provider.ANTIGRAVITY) || !!keyed) &&
              (tool.provider !== Provider.ACP || upgradeOnlySupported),
            upgradeOnlySupported,
            cliLatest(this.checks, worker.id, tool),
            tool.install && this.#logs.get(`${worker.id}/${tool.provider}/${tool.toolId}`)?.get(tool.install.installId),
          ),
        );
    }
  }

  /** InstallCli: one worker, or every owned worker where the provider has an update. */
  async install(request: ui.InstallCliRequest, signal?: AbortSignal): Promise<ui.InstallCliResponse> {
    const key = keyOf(request.provider);

    signal?.throwIfAborted();

    if (request.provider === Provider.ACP) {
      if (!request.toolId || !request.expectedSource)
        throw new ConnectError("Choose an ACP CLI from the current worker report.", Code.InvalidArgument);

      if (request.allWorkers) throw new ConnectError("Choose each ACP CLI on its own worker.", Code.InvalidArgument);
    } else if (!key || request.toolId || request.expectedSource)
      throw new ConnectError("Canopy cannot install or update this provider CLI.", Code.InvalidArgument);

    if (request.installId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(request.installId))
      throw new ConnectError("install_id must be a UUID", Code.InvalidArgument);

    const version =
      request.version ||
      (!request.allWorkers && this.checks.get(request.workerId, request.provider)?.version) ||
      (request.provider !== Provider.ANTIGRAVITY && this.latest.get(request.provider)?.version) ||
      "latest";

    if (request.provider !== Provider.ACP && version !== "latest" && !SEMVER.test(version))
      throw new ConnectError(`"${version}" is not a version (X.Y.Z or latest)`, Code.InvalidArgument);

    if (!request.allWorkers) {
      if (!request.workerId) throw new ConnectError("choose a worker", Code.InvalidArgument);
      const started = await this.#installOn(request.workerId, version, request, signal);

      return create(ui.InstallCliResponseSchema, { started: started ? [request.workerId] : [] });
    }

    const userId = this.#options.userId;

    const owned = await this.#run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return yield* sql<{
          id: string;
        }>`SELECT id FROM workers WHERE owner_user_id = ${userId} AND archived_at IS NULL AND revoked_at IS NULL ORDER BY name`;
      }),
    );

    const rows = await this.#rows(owned.map((w) => w.id));
    const started: string[] = [];
    const skipped: string[] = [];

    for (const row of rows.values()) {
      const tool = row.report?.tools.find((t) => t.provider === request.provider && t.toolId === request.toolId);

      // "Update all": only where it is installed and behind.
      if (
        !tool?.version ||
        !newer(
          version === "latest" ? (this.checks.get(row.id, request.provider)?.version ?? "") : version,
          tool.version,
        )
      )
        continue;

      try {
        const dispatched = await this.#installOn(
          row.id,
          version === "latest" ? this.checks.get(row.id, request.provider)?.version || "latest" : version,
          request,
          signal,
        );

        if (dispatched) started.push(row.id);
      } catch (error) {
        skipped.push(`${row.name}: ${error instanceof Error ? error.message.replace(/^\[\w+\] /, "") : String(error)}`);
      }
    }

    return create(ui.InstallCliResponseSchema, { started, skipped });
  }

  async #installOn(
    workerId: string,
    version: string,
    request: ui.InstallCliRequest,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const { provider, upgradeOnly, allWorkers: bulk, installId: attemptId } = request;
    const row = (await this.#rows([workerId])).get(workerId);

    // Another owner's (or a shared) worker looks like a missing one.
    if (!row?.owned) throw new ConnectError("worker not found", Code.NotFound);
    const connection = this.#options.link.connections.get(workerId);

    if (!connection?.isOpen) throw new ConnectError("the worker is offline", Code.Unavailable);

    if (!connection.hello.capabilities.includes("cli_install"))
      throw new ConnectError("this worker cannot install CLIs; update it first", Code.FailedPrecondition);

    if (upgradeOnly && !connection.hello.capabilities.includes(CLI_INSTALL_UPGRADE_ONLY_CAPABILITY))
      throw new ConnectError("Update this worker, then retry Update all.", Code.FailedPrecondition);

    if (
      (provider === Provider.ACP || provider === Provider.ANTIGRAVITY) &&
      !connection.hello.capabilities.includes(ACP_CLI_UPDATES_CAPABILITY)
    )
      throw new ConnectError("Update this worker to manage this CLI.", Code.FailedPrecondition);
    const tool = row.report?.tools.find((t) => t.provider === provider && t.toolId === request.toolId);

    if (!tool)
      throw new ConnectError(
        "the worker has not reported its CLIs yet; check for updates and try again",
        Code.FailedPrecondition,
      );

    const label = provider === Provider.ACP ? tool.label || "ACP agent" : LABELS[keyOf(provider)!];

    if (provider === Provider.ACP) {
      if (tool.updateSource !== request.expectedSource)
        throw new ConnectError(
          "The ACP update source changed. Check for updates and select this CLI again.",
          Code.FailedPrecondition,
        );
      version = version === "latest" ? tool.latestVersion : version;

      if (!validAcpToolVersion(tool, version))
        throw new ConnectError("Choose a valid release version for this ACP agent.", Code.InvalidArgument);
    }

    // Supported mise recipes opt in; other external managers and images stay blocked regardless of claims.
    if (!canInstallCli(tool)) {
      const managed = managedBy(tool);
      const how = tool.manualCommand ? ` Run \`${tool.manualCommand}\` on the machine.` : "";
      throw new ConnectError(
        `${managed ? `${label} is managed by ${managed}.` : tool.detail || `${label} cannot be installed from Canopy here.`}${how}`,
        Code.FailedPrecondition,
      );
    }

    // Let the worker verify already-reached targets against its actual installation when retrying a queued update.
    if (
      provider === Provider.ACP &&
      tool.agentId === "pi" &&
      (parsePiAcpVersion(tool.version) || parsePiAcpVersion(version)) &&
      !reachedAcpVersion(tool.agentId, version, tool.version) &&
      !(upgradeOnly && reachedAcpVersion(tool.agentId, tool.version, version))
    )
      throw new ConnectError(
        "Choose a Pi release that keeps or increases both the adapter and engine versions.",
        Code.InvalidArgument,
      );

    const running = runningTurns(row, tool);

    if (running > 0)
      throw new ConnectError(
        `${label} has ${running} running turn${running === 1 ? "" : "s"} on this worker; try again when ${running === 1 ? "it finishes" : "they finish"}`,
        Code.FailedPrecondition,
      );
    const installId = attemptId || Bun.randomUUIDv7();

    signal?.throwIfAborted();

    const result = await connection.sendCommand(
      {
        case: "installCli",
        value: {
          provider,
          version,
          installId,
          upgradeOnly,
          toolId: request.toolId,
          expectedSource: request.expectedSource,
        },
      },
      60_000,
    );

    if (!result.ok) {
      if (upgradeOnly && result.errorCode === "CLI_ALREADY_CURRENT") return false;

      // An untracked click can use the status of the existing attempt. Update all tracks its own ID and must
      // reconcile an explicit refusal with the next snapshot.
      if (result.errorCode === "CLI_INSTALL_SAME_TARGET_RUNNING" && !attemptId) return false;

      throw new ConnectError(
        result.errorMessage || result.errorCode || "the install did not start",
        installRefusalCode(result.errorCode),
      );
    }

    const userId = this.#options.userId;
    await this.#run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO audit_log (id, actor_user_id, action, target_type, target_id, details)
        VALUES (${Bun.randomUUIDv7()}, ${userId}, 'worker.cli.install', 'worker', ${workerId},
                ${JSON.stringify({ installId, provider: keyOf(provider) ?? "acp", ...(tool.toolId && { toolId: tool.toolId, agentId: tool.agentId }), version, from: tool.version, method: CliInstallMethod[tool.method]?.toLowerCase(), bulk })})`;
      }),
    );
    this.#options.log(
      `worker ${workerId}: installing ${keyOf(provider) ?? `acp/${tool.toolId}`} ${version} (was ${tool.version || "not installed"})`,
    );

    return true;
  }

  /** "Check for updates": latest versions now, and the owner's online workers look at their CLIs again. */
  async check(
    request: ui.CheckCliUpdatesRequest,
    workers: readonly ui.Worker[],
    checkAcp = true,
    signal?: AbortSignal,
  ): Promise<ui.CheckCliUpdatesResponse> {
    const targets = workers.filter((w) => !request.workerId || w.id === request.workerId);

    if (request.workerId && targets.length === 0) throw new ConnectError("worker not found", Code.NotFound);
    const owned = await this.#rows(targets.map((w) => w.id));
    const skipped: string[] = [];
    signal?.throwIfAborted();
    await Promise.all([
      this.checks.tick(request.workerId, true),
      ...targets.map(async (worker) => {
        if (!owned.get(worker.id)?.owned) return;
        const connection = this.#options.link.connections.get(worker.id);

        if (!connection?.isOpen) return void skipped.push(`${worker.name}: offline`);

        if (!connection.hello.capabilities.includes("cli_install"))
          return void skipped.push(`${worker.name}: the worker is too old to report its CLIs`);

        const result = await connection
          .sendCommand(
            {
              case: "probeProviders",
              value: {
                checkCliUpdates: checkAcp && connection.hello.capabilities.includes(ACP_CLI_UPDATES_CAPABILITY),
              },
            },
            60_000,
          )
          .catch((cause: unknown) => ({
            ok: false,
            errorMessage: cause instanceof Error ? cause.message : String(cause),
            errorCode: "",
          }));

        if (!result.ok) skipped.push(`${worker.name}: ${result.errorMessage || result.errorCode}`);
      }),
    ]);
    await this.#options.changed(request.workerId);

    // A profile id is local to a worker. A fleet check publishes individual results in the worker snapshots.
    const target =
      checkAcp && request.workerId ? (await this.#rows([request.workerId])).get(request.workerId) : undefined;

    const connection = target && this.#options.link.connections.get(target.id);
    const checkedReport = connection?.isOpen ? (connection.latestCliTools ?? target?.report) : target?.report;

    const acp =
      target &&
      checkedReport &&
      (!connection?.isOpen || connection.hello.capabilities.includes(ACP_CLI_UPDATES_CAPABILITY))
        ? configuredTools(target, checkedReport).flatMap((tool) =>
            tool.provider === Provider.ACP ? (cliLatest(this.checks, target.id, tool) ?? []) : [],
          )
        : [];

    return create(ui.CheckCliUpdatesResponseSchema, {
      latest: [
        ...KEYS.map(([key, provider]) => {
          const latest = this.checks.get(targets.find((worker) => owned.get(worker.id)?.owned)?.id ?? "", provider);

          return {
            provider,
            version: latest?.version ?? "",
            error: latest?.error ?? `${LABELS[key]}: not checked`,
            ...(latest && { checkedAt: timestampFromDate(new Date(latest.checkedAt)) }),
          };
        }),
        ...acp,
      ],
      skipped,
    });
  }
}

function installRefusalCode(code: string): Code {
  if (code === "INVALID_VERSION") return Code.InvalidArgument;

  if (code === "CLI_INSTALL_RUNNING" || code === "CLI_INSTALL_SAME_TARGET_RUNNING") return Code.Aborted;

  return Code.FailedPrecondition;
}
