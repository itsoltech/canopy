import { runDatabase } from "../database-runner.ts";
import { create, fromJson, toJson } from "@bufbuild/protobuf";
import { timestampFromDate, timestampDate } from "@bufbuild/protobuf/wkt";
import { agentToolPackages, managedAgentTool, type AgentToolPackage } from "@canopy/domain/release/agent-tools";
import { agentToolRows } from "./agent-tool-rows.ts";
import { ui, Provider, type AgentTool } from "@canopy/contracts";
import { isCheckInterval, nextUpdateCheck } from "@canopy/domain/update-checks";
import { Code, ConnectError } from "@connectrpc/connect";
import { cliCheckRows, saveCliUpdateChecks, setCliUpdateInterval, type CliCheckRow } from "../store/worker-cli.ts";
import type { CoreRuntime } from "./core.ts";
import { antigravityPlatform, CliLatestSource, KEYS, type CliLatestOptions, type Latest } from "./cli-latest.ts";

type CheckScope = "scheduled" | "manual" | ReadonlySet<string>;

/** Latest-version lookups belong to the gateway. Each owner's worker has its own durable snapshot and clock. */
export class CliUpdateChecks {
  readonly #latest = new Map<string, ui.CliLatest[]>();
  #running: Promise<void> | undefined;
  constructor(
    readonly runtime: Pick<CoreRuntime, "runPromise">,
    readonly userId: string,
    readonly options?: CliLatestOptions,
  ) {}

  rows(workerId = ""): Promise<readonly CliCheckRow[]> {
    return runDatabase(this.runtime, cliCheckRows(this.userId, workerId));
  }

  async decorate(workers: ui.Worker[]): Promise<void> {
    for (const row of await this.rows()) {
      const worker = workers.find((w) => w.id === row.id);

      if (!worker) continue;
      const latest = this.#read(row);
      worker.cliUpdateCheckMinutes = row.override_minutes ?? undefined;
      worker.effectiveCliUpdateCheckMinutes = row.override_minutes ?? row.account_minutes ?? 360;
      worker.cliUpdatesCheckedAt = latest.find((item) => !item.toolId)?.checkedAt;
      const last = worker.cliUpdatesCheckedAt ? timestampDate(worker.cliUpdatesCheckedAt).getTime() : 0;
      const next = nextUpdateCheck(last, worker.effectiveCliUpdateCheckMinutes, Date.now());
      worker.cliUpdatesNextCheckAt = next === undefined ? undefined : timestampFromDate(new Date(next));
    }
  }

  #read(row: CliCheckRow): ui.CliLatest[] {
    const saved = row.latest ? fromJson(ui.CheckCliUpdatesResponseSchema, row.latest).latest : [];

    const latest =
      row.checked_platform === antigravityPlatform(row)
        ? saved
        : saved.filter((p) => p.provider !== Provider.ANTIGRAVITY);

    this.#latest.set(row.id, latest);

    return latest;
  }

  agentTool(workerId: string, tool: AgentTool) {
    const key = agentToolPackages.get(tool);

    return this.#latest.get(workerId)?.find((item) => item.provider === Provider.UNSPECIFIED && item.toolId === key);
  }

  get(workerId: string, provider: Provider): Latest | undefined {
    const latest = this.#latest.get(workerId)?.find((item) => item.provider === provider && !item.toolId);

    return latest
      ? {
          version: latest.version,
          error: latest.error,
          checkedAt: latest.checkedAt ? timestampDate(latest.checkedAt).getTime() : 0,
        }
      : undefined;
  }

  tick(workerId = "", manual = false, now = Date.now()) {
    return this.#enqueue(workerId, manual ? "manual" : "scheduled", now);
  }

  /** Check tools only for workers that just reported managed binaries. Keep the provider check clock intact. */
  checkAutomation(ids: ReadonlySet<string>) {
    return this.#enqueue(ids.size === 1 ? (ids.values().next().value ?? "") : "", ids, Date.now());
  }

  async #enqueue(workerId: string, scope: CheckScope, now: number): Promise<void> {
    // Wait for a concurrent pass, then re-read settings. Manual checks are never swallowed by a timer.
    if (this.#running) {
      await this.#running;

      return this.#enqueue(workerId, scope, now);
    }

    this.#running = this.#check(workerId, scope, now);

    try {
      await this.#running;
    } finally {
      this.#running = undefined;
    }
  }

  async #check(workerId: string, scope: CheckScope, now: number): Promise<void> {
    const rows = await this.rows(workerId);

    if (workerId && !rows.length) throw new ConnectError("worker not found", Code.NotFound);

    const targets = scope === "manual" || scope === "scheduled" ? rows : rows.filter((row) => scope.has(row.id));
    const ids = targets.map((row) => row.id);
    const reports = await runDatabase(this.runtime, agentToolRows(this.userId, ids));

    const releases = new Map<AgentToolPackage, ReturnType<CliLatestSource["checkAgentTool"]>>();

    for (const row of targets) {
      const previous = this.#read(row);
      const checked = previous.find((item) => !item.toolId)?.checkedAt;
      const last = checked ? timestampDate(checked).getTime() : 0;
      const next = nextUpdateCheck(last, row.override_minutes ?? row.account_minutes ?? 360, now);

      const platform = antigravityPlatform(row);

      if (scope === "scheduled" && next === undefined) continue;

      const due =
        scope === "manual" ||
        (scope === "scheduled" && next !== undefined && (next <= now || row.checked_platform !== platform));

      const tools = reports.get(row.id)?.report?.tools ?? [];
      const packages = tools.flatMap((tool) => managedAgentTool(tool) ?? []);

      const toCheck = packages.filter(
        (key) => due || scope !== "scheduled" || !previous.some((item) => item.toolId === key),
      );

      if (!due && !toCheck.length) continue;
      const source = new CliLatestSource(this.options, row);
      const providers = due ? source.refresh() : undefined;

      const automation = await Promise.all(
        toCheck.map(async (toolId) => {
          const check = releases.get(toolId) ?? source.checkAgentTool(toolId);
          releases.set(toolId, check);
          const result = await check;

          return create(ui.CliLatestSchema, {
            toolId,
            version: result.version || previous.find((item) => item.toolId === toolId)?.version || "",
            error: result.error,
            checkedAt: timestampFromDate(new Date(now)),
          });
        }),
      );

      await providers;

      const latest = due
        ? KEYS.map(([, provider]) => {
            const found = source.get(provider);

            return create(ui.CliLatestSchema, {
              provider,
              version: found?.version || previous.find((p) => p.provider === provider && !p.toolId)?.version || "",
              error: found?.error ?? "Could not check for updates",
              checkedAt: timestampFromDate(new Date(now)),
            });
          })
        : previous.filter((item) => !toCheck.some((key) => key === item.toolId));

      latest.push(...automation);

      const json = JSON.stringify(
        toJson(ui.CheckCliUpdatesResponseSchema, create(ui.CheckCliUpdatesResponseSchema, { latest })),
      );

      await runDatabase(this.runtime, saveCliUpdateChecks(this.userId, row.id, json, platform));
      this.#latest.set(row.id, latest);
    }
  }

  async setWorker(request: ui.SetWorkerCliUpdateSettingsRequest): Promise<void> {
    const { workerId, intervalMinutes, expectedConfigVersion } = request;

    if (!workerId) throw new ConnectError("worker not found", Code.NotFound);

    if (intervalMinutes !== undefined && !isCheckInterval(intervalMinutes))
      throw new ConnectError("invalid check interval", Code.InvalidArgument);

    if (!(await this.rows(workerId)).length) throw new ConnectError("worker not found", Code.NotFound);
    const patch = JSON.stringify(intervalMinutes === undefined ? {} : { cliUpdateCheckMinutes: intervalMinutes });

    const rows = await runDatabase(
      this.runtime,
      setCliUpdateInterval(this.userId, workerId, expectedConfigVersion, patch),
    );

    if (!rows.length) throw new ConnectError("worker configuration changed; reload and retry", Code.FailedPrecondition);
  }
}
