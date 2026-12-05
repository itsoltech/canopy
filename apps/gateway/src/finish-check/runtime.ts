import type { CommandResult, ThreadEvent } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { isSqlite } from "../store/storage-sql.ts";
import { finishSample } from "./admission.ts";
import { finishDecision, warrantsCheck } from "./assessment.ts";
import { currentFinish, finishUnknown, releaseFinishRoom, settleFinish } from "./results.ts";
import { publishFinish } from "./sources.ts";
import type { FinishRow, FinishSource } from "./types.ts";

interface FinishHost {
  owner: string;
  run<A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>): Promise<A>;
  generate(job: FinishRow, source: FinishSource, prompt: string, admit: () => Promise<void>): Promise<CommandResult>;
  complete(job: FinishRow, evidenceId: string, admit: () => Promise<void>): Promise<string | undefined>;
  publish(notice: { threadId: string; seq: bigint; event: ThreadEvent }): void;
  log(): void;
}

export class FinishChecks {
  readonly #host: FinishHost;
  #running: Promise<void> | undefined;
  #next = 0;

  constructor(host: FinishHost) {
    this.#host = host;
  }

  /** Model work is independent of the bot claim loop. On shutdown its admission checks see the stop signal. */
  tick(signal: AbortSignal) {
    if (this.#running || Date.now() < this.#next || signal.aborted) return;
    this.#next = Date.now() + 500;
    this.#running = this.#poll(signal)
      .catch(() => this.#host.log())
      .finally(() => {
        this.#running = undefined;
      });
  }
  async drain() {
    await this.#running;
  }

  #transaction<A, E>(run: (sql: SqlClient.SqlClient) => Effect.Effect<A, E, SqlClient.SqlClient>) {
    return this.#host.run(SqlClient.SqlClient.use((sql) => sql.withTransaction(run(sql))));
  }

  async #poll(signal: AbortSignal) {
    const owner = this.#host.owner;

    const pending = await this.#host.run(
      SqlClient.SqlClient.use((sql) =>
        isSqlite(sql)
          ? sql`SELECT 1 FROM finish_checks WHERE owner_user_id=${owner} AND state IN ('queued','checking','reacting')
        UNION ALL SELECT 1 FROM bot_room_jobs j JOIN finish_checks c ON c.source_id=j.id AND c.kind='room'
        WHERE j.status='checking' AND c.state='cancelled' AND c.owner_user_id=${owner} LIMIT 1`
          : Effect.succeed([]),
      ),
    );

    if (!pending.length || signal.aborted) return;

    const jobs = await this.#transaction((sql) =>
      Effect.gen(function* () {
        const expired = yield* sql<FinishRow>`SELECT * FROM finish_checks WHERE owner_user_id=${owner}
        AND state IN ('queued','checking','reacting') AND deadline_ms<=${Date.now()} ORDER BY deadline_ms LIMIT 24`;

        for (const row of expired) yield* finishUnknown(sql, row, "timeout");

        const held = yield* sql<FinishRow>`SELECT c.* FROM finish_checks c JOIN bot_room_jobs j ON j.id=c.source_id
        WHERE c.owner_user_id=${owner} AND c.kind='room' AND c.state='cancelled' AND j.status='checking' LIMIT 24`;

        for (const row of held) yield* releaseFinishRoom(sql, row);

        return yield* sql<FinishRow>`SELECT * FROM finish_checks WHERE owner_user_id=${owner} AND state IN ('queued','checking')
        AND deadline_ms>${Date.now()} ORDER BY deadline_ms LIMIT 2`;
      }),
    );

    await Promise.all(
      jobs.map(async (job) => {
        try {
          await this.#check(job, signal);
        } catch {
          await this.#transaction((sql) =>
            finishUnknown(sql, job, Date.now() >= job.deadline_ms ? "timeout" : "unavailable"),
          );
        }
      }),
    );
  }

  async #check(job: FinishRow, signal: AbortSignal) {
    const start = await this.#transaction((sql) =>
      Effect.gen(function* () {
        const source = yield* currentFinish(sql, job, job.state);

        const eligible = source && (job.kind === "room" || warrantsCheck(source.source));
        const sampleSkipped = job.mode === "shadow" && finishSample(job.source_id) < 1;

        if (!source || signal.aborted || (!eligible && !sampleSkipped)) {
          yield* finishUnknown(sql, job, source ? "skipped" : "superseded");

          return;
        }

        yield* sql`UPDATE finish_checks SET state='checking',eligible=${eligible ? 1 : 0},digest=${source.packet.digest},model=${source.source.model},
        deadline_ms=min(deadline_ms,${source.source.deadlineMs ?? job.deadline_ms}) WHERE id=${job.id} AND state=${job.state}`;

        if (
          source.packet.partial ||
          (source.source.blocked &&
            !(source.source.blocked === "unknown" && job.kind === "bot" && job.mode === "continue"))
        ) {
          yield* settleFinish(sql, job, {
            verdict: source.source.blocked ?? "unknown",
            requirement: "",
            gap: "",
            evidenceIds: [],
            suggestedAction: "none",
          });

          return;
        }

        yield* sql`UPDATE finish_checks SET generation_started=1 WHERE id=${job.id}`;

        return source;
      }),
    );

    if (!start) return;

    const admit = async (state: string) => {
      signal.throwIfAborted();
      const valid = await this.#transaction((sql) => Effect.map(currentFinish(sql, job, state), (v) => Boolean(v)));

      if (!valid || signal.aborted) throw new Error("Finish check superseded");
    };

    const result = await this.#host.generate(job, start.source, start.packet.prompt, () => admit("checking"));
    const candidate = finishDecision(result.ok ? result.generatedText : "", start.packet);

    const usages = result.consumedUsages.length
      ? result.consumedUsages
      : result.consumedUsage
        ? [result.consumedUsage]
        : [];

    const tokens = usages.length ? usages.reduce((n, u) => n + Number(u.inputTokens + u.outputTokens), 0) : null;

    const cost =
      usages.length && usages.every((u) => u.reportedCostUsd !== undefined || u.costUsd > 0)
        ? usages.reduce((n, u) => n + (u.reportedCostUsd ?? u.costUsd), 0)
        : null;

    const settled = await this.#transaction((sql) =>
      Effect.gen(function* () {
        // Reconcile exactly once, including when a reset removed the source while the worker was answering.
        yield* sql`UPDATE finish_budget_reservations SET tokens=coalesce(${tokens},tokens),settled=1
          WHERE id=${job.id} AND owner_user_id=${job.owner_user_id} AND settled=0`;
        yield* sql`UPDATE finish_checks SET tokens=${tokens},cost_usd=${cost} WHERE id=${job.id}`;

        if (signal.aborted || !result.ok) {
          yield* finishUnknown(sql, job, "unavailable");

          return;
        }

        return yield* settleFinish(sql, job, candidate);
      }),
    );

    if (settled?.notice) this.#host.publish(settled.notice);
    const external = settled?.external;

    if (!external) return;
    const text = await this.#host.complete(job, external, () => admit("reacting"));

    const notice = await this.#transaction((sql) =>
      Effect.gen(function* () {
        if (!text || signal.aborted || !(yield* currentFinish(sql, job, "reacting"))) {
          yield* finishUnknown(sql, job, "unavailable");

          return;
        }

        const sent = yield* publishFinish(sql, job, text);

        if (!sent) {
          yield* finishUnknown(sql, job, "superseded");

          return;
        }

        yield* sql`UPDATE finish_checks SET state='finished',decision='completed_step',elapsed_ms=${Date.now() - job.created_ms}
        WHERE id=${job.id} AND state='reacting'`;

        return sent;
      }),
    );

    if (notice) this.#host.publish(notice);
  }
}
