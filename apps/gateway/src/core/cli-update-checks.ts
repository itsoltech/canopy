import { runDatabase } from "../database-runner.ts";
import { create, fromJson, toJson } from "@bufbuild/protobuf";
import { timestampFromDate, timestampDate } from "@bufbuild/protobuf/wkt";
import { ui, Provider } from "@canopy/contracts";
import { isCheckInterval, nextUpdateCheck } from "@canopy/domain/update-checks";
import { Code, ConnectError } from "@connectrpc/connect";
import { cliCheckRows, saveCliUpdateChecks, setCliUpdateInterval, type CliCheckRow } from "../store/worker-cli.ts";
import type { CoreRuntime } from "./core.ts";
import { antigravityPlatform, CliLatestSource, KEYS, type CliLatestOptions, type Latest } from "./cli-latest.ts";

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
      worker.cliUpdatesCheckedAt = latest[0]?.checkedAt;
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

  async tick(workerId = "", manual = false, now = Date.now()): Promise<void> {
    // Wait for a concurrent pass, then re-read settings. Manual checks are never swallowed by a timer.
    if (this.#running) {
      await this.#running;

      return this.tick(workerId, manual, now);
    }

    this.#running = this.#check(workerId, manual, now);

    try {
      await this.#running;
    } finally {
      this.#running = undefined;
    }
  }

  async #check(workerId: string, manual: boolean, now: number): Promise<void> {
    const rows = await this.rows(workerId);

    if (workerId && !rows.length) throw new ConnectError("worker not found", Code.NotFound);

    for (const row of rows) {
      const previous = this.#read(row);
      const checked = previous[0]?.checkedAt;
      const last = checked ? timestampDate(checked).getTime() : 0;
      const next = nextUpdateCheck(last, row.override_minutes ?? row.account_minutes ?? 360, now);

      const platform = antigravityPlatform(row);

      if (!manual && (next === undefined || (next > now && row.checked_platform === platform))) continue;
      const source = new CliLatestSource(this.options, row);
      await source.refresh();

      const latest = KEYS.map(([, provider]) => {
        const found = source.get(provider);

        return create(ui.CliLatestSchema, {
          provider,
          version: found?.version || previous.find((p) => p.provider === provider && !p.toolId)?.version || "",
          error: found?.error ?? "Could not check for updates",
          checkedAt: timestampFromDate(new Date(now)),
        });
      });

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
