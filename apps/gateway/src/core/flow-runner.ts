import { emptyEvent } from "@canopy/domain/automations";
import { Schema } from "effect";
import { detachDatabaseScope } from "../database-runner.ts";
import { dueFlows, interruptFlowRuns, type FlowRow } from "../store/automations.ts";
import { ownerModuleEnabled } from "../store/module-access.ts";
import { nextStoredCronRun } from "../store/cron.ts";
import { coreState, InvalidError } from "./core-context.ts";
import type { GatewayCore } from "./core.ts";
import { admitFlow, readGraph } from "./core-automations.ts";
import { createFlowPulls } from "./flow-pulls.ts";
import { pollThreads } from "./flow-threads.ts";
import { createFlowIssues } from "./flow-issues.ts";

const readCursor = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ since: Schema.String, cursor: Schema.String })),
);

export class FlowRunner {
  #timer: ReturnType<typeof setInterval> | undefined;
  #running: Promise<void> | undefined;
  #pulls: ReturnType<typeof createFlowPulls> | undefined;
  #issues: ReturnType<typeof createFlowIssues> | undefined;
  #stop = new AbortController();
  constructor(private readonly core: GatewayCore) {}

  async recover() {
    const { actions, options } = this.core[coreState];
    await actions.run(interruptFlowRuns(options.userId));
  }

  start() {
    if (this.#timer) return;
    this.#stop = new AbortController();
    this.#timer = detachDatabaseScope(() =>
      setInterval(() => {
        this.#running ??= this.tick()
          .catch(() => {
            this.core[coreState].options.log?.("Couldn’t check automations. Retrying shortly.");
          })
          .finally(() => {
            this.#running = undefined;
          });
      }, 5000),
    );
  }

  async stop() {
    clearInterval(this.#timer);
    this.#timer = undefined;
    this.#stop.abort();
    await this.#running;
    await this.#issues?.dispose();
    this.#issues = undefined;
    await this.#pulls?.dispose();
    this.#pulls = undefined;
  }

  async tick(now = new Date()) {
    const { actions, options } = this.core[coreState];
    const rows = await actions.run(dueFlows(options.userId, now.toISOString()));

    if (!rows.length || !(await actions.run(ownerModuleEnabled(options.userId, "threads")))) return;

    for (const row of rows) {
      if (this.#stop.signal.aborted || options.relocation?.draining) return;
      await this.#process(row, now);
    }
  }

  async #process(row: FlowRow, now: Date) {
    const { trigger, flow } = readGraph(row.graphJson);

    if (trigger.kind === "manual") return;

    if (trigger.kind === "cron") {
      const next = nextStoredCronRun(trigger.cron, trigger.timezone, now);
      await admitFlow(this.core, row, flow, {
        events: [emptyEvent("cron")],
        cursor: "",
        nextRunAt: next?.toISOString() ?? "",
        status: next ? "" : "No more runs scheduled.",
      });

      return;
    }

    const { since, cursor } = row.cursor ? readCursor(row.cursor) : { since: row.nextRunAt, cursor: "" };

    const signal = this.#stop.signal;
    let result;

    try {
      if (trigger.kind === "thread") result = await pollThreads(this.core, trigger, cursor, since, signal);
      else if (trigger.kind === "pull")
        result = await (this.#pulls ??= createFlowPulls(this.core)).poll(trigger, cursor, since, signal);
      else result = await (this.#issues ??= createFlowIssues(this.core)).poll(trigger, cursor, since, signal);
    } catch (error) {
      result = {
        cursor,
        events: [],
        status:
          error instanceof InvalidError ? error.message : "Couldn’t check for events. Check the project’s connections.",
      };
    }

    if (signal.aborted || this.core[coreState].options.relocation?.draining) return;
    await admitFlow(this.core, row, flow, {
      ...result,
      cursor: JSON.stringify({ since, cursor: result.cursor }),
      nextRunAt: new Date(now.getTime() + (trigger.kind === "thread" ? 15000 : 120000)).toISOString(),
    });
  }
}
