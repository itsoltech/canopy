import { detachDatabaseScope, runDatabase } from "../database-runner.ts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { inactiveArchiveCandidates } from "../store/thread-inactivity-archive.ts";
import { coreLog } from "./core-broadcast.ts";
import { coreState, describeError } from "./core-context.ts";
import { coreArchiveThread } from "./core-threads.ts";
import type { GatewayCore } from "./core.ts";

export class ThreadInactivityArchive {
  #timer: ReturnType<typeof setInterval> | undefined;
  #running: Promise<void> | undefined;

  constructor(readonly core: GatewayCore) {}

  start(): void {
    this.#timer ??= setInterval(() => this.#tick(), 60_000);
    this.#timer.unref();
    this.#tick();
  }

  async stop(): Promise<void> {
    clearInterval(this.#timer);
    this.#timer = undefined;
    await this.#running;
  }

  #tick(): void {
    this.#running ??= detachDatabaseScope(() => this.#archiveBatch())
      .catch((cause: unknown) => coreLog(this.core, `Inactive thread archive sweep failed: ${describeError(cause)}`))
      .finally(() => {
        this.#running = undefined;
      });
  }

  async #archiveBatch(): Promise<void> {
    const { runtime, userId } = this.core[coreState].options;

    const candidates = await runDatabase(
      runtime,
      Effect.flatMap(SqlClient.SqlClient, (sql) => inactiveArchiveCandidates(sql, userId)),
    );

    for (const { id } of candidates) {
      if (!this.#timer) return;

      try {
        await coreArchiveThread(this.core, id, true, "inactivity");
      } catch (error) {
        coreLog(this.core, `Inactive thread archive failed: ${describeError(error)}`);
      }
    }
  }
}
