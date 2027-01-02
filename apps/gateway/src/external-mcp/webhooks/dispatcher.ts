import { decryptSecret } from "@canopy/db/secrets";
import { Effect, type ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { detachDatabaseScope, runDatabase } from "../../database-runner.ts";
import { queryRpc } from "../../diagnostics/query-context.ts";
import type { Database } from "../store-records.ts";
import { ToolInputError } from "../tools-definition.ts";
import { sendWebhook } from "./http.ts";
import { heads, prepare, finish, recordTest, type Attempt } from "./outbox.ts";
import type { Destination } from "./subscriptions.ts";

export interface Options {
  ownerId: string;
  secretsKey: Buffer;
  runtime: Pick<ManagedRuntime.ManagedRuntime<Database, unknown>, "runPromise">;
  send?: typeof sendWebhook;
  now?: () => number;
  retryMs?: number;
  timeoutMs?: number;
  log?: (message: string) => void;
}

const concurrency = 4;
const reconcileMs = 5_000;

export class WebhookDispatcher {
  readonly #jobs = new Map<string, Promise<void>>();
  readonly #requests = new Map<AbortController, Destination>();
  #scan: Promise<void> | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #closing = false;
  #again = false;
  #accepting = () => false;
  readonly now: () => number;
  constructor(readonly options: Options) {
    this.now = options.now ?? Date.now;
  }

  run<A, E>(work: (sql: Database) => Effect.Effect<A, E>, transaction = true) {
    return runDatabase(
      this.options.runtime,
      SqlClient.SqlClient.use((sql) => (transaction ? sql.withTransaction(work(sql)) : work(sql))).pipe(queryRpc),
    );
  }

  start(accepting: () => boolean) {
    this.#accepting = accepting;
    this.wake();
  }

  cancel(matches: (row: Destination) => boolean) {
    for (const [request, row] of this.#requests) if (matches(row)) request.abort();
  }

  // Revoking an OAuth token or replaying a refresh token can delete its grant without an owner RPC.
  async recheckGrants() {
    const active = [...this.#requests].filter(([, row]) => row.grant_id !== null);

    if (!active.length) return;

    const valid = await this.run(
      (sql) => sql<{ id: string }>`SELECT id FROM external_mcp_webhook_routes
        WHERE owner_user_id=${this.options.ownerId} AND grant_id IS NOT NULL AND active`,
      false,
    );

    const ids = new Set(valid.map(({ id }) => id));

    for (const [request, row] of active) if (!ids.has(row.id)) request.abort();
  }

  async close() {
    this.#closing = true;
    clearTimeout(this.#timer);
    this.cancel(() => true);
    await this.#scan;
    await Promise.allSettled(this.#jobs.values());
  }

  readonly wake = () => {
    if (this.#closing) return;

    if (this.#scan) {
      this.#again = true;

      return;
    }

    this.#schedule(0);
  };

  #schedule(ms: number) {
    clearTimeout(this.#timer);
    this.#timer = detachDatabaseScope(() =>
      setTimeout(() => {
        this.#scan = this.#drain()
          .catch(() => {
            this.options.log?.("Could not check the webhook queue.");

            return reconcileMs;
          })
          .then((delay) => {
            this.#scan = undefined;

            if (!this.#closing) this.#schedule(this.#again ? 0 : delay);
            this.#again = false;
          });
      }, ms),
    );
    this.#timer.unref?.();
  }

  async #drain() {
    let delay = reconcileMs;

    if (!this.#accepting() || this.#jobs.size >= concurrency) return delay;
    const pending = await this.run((sql) => heads(sql, this.options.ownerId), false);

    for (const head of pending) {
      if (this.#closing || this.#jobs.size >= concurrency) break;

      if (this.#jobs.has(head.webhook_id)) continue;
      const wait = head.next_attempt_ms - this.now();

      if (wait > 0) {
        delay = Math.min(delay, wait);
        continue;
      }

      const job = this.#deliver(head.id)
        .catch(() => {
          this.options.log?.("Could not process a queued webhook.");

          return false;
        })
        .then((done) => {
          this.#jobs.delete(head.webhook_id);

          if (done) this.wake();
        });

      this.#jobs.set(head.webhook_id, job);
    }

    return delay;
  }

  async #deliver(id: string) {
    const { ownerId, secretsKey, retryMs = 1_000 } = this.options;
    const item = await this.run((sql) => prepare(sql, ownerId, secretsKey, id, this.now()));

    if (!item) return true;

    if (this.#closing || !this.#accepting()) return false;
    const { row, body } = item;
    const result = await this.#post(row, body);

    if (!result || this.#closing) return false;
    await this.run((sql) => finish(sql, ownerId, row, result, this.now(), retryMs));

    return true;
  }

  async test(row: Destination, signal: AbortSignal) {
    const id = crypto.randomUUID();
    const event = "webhook.test";
    const timestamp = new Date(this.now()).toISOString();
    const body = JSON.stringify({ id, event, timestamp, thread: null, finalMessage: "", pendingInteractions: [] });
    const result = await this.#post(row, body, signal);

    if (!result) throw new ToolInputError("The webhook test was cancelled.");
    await this.run((sql) => recordTest(sql, this.options.ownerId, row.id, id, result));

    return { id, event, timestamp, ...result, attemptCount: 1 };
  }

  async #post(row: Destination, body: string, caller?: AbortSignal): Promise<Attempt | undefined> {
    const { send = sendWebhook, secretsKey, timeoutMs = 10_000 } = this.options;
    const deadline = Math.min(row.expires_at ? Date.parse(row.expires_at) : Infinity, row.grant_expires_at ?? Infinity);

    if (!row.active || deadline <= this.now() || this.#closing || !this.#accepting())
      throw new ToolInputError("Check that the webhook has not expired and its authorization is active.");
    const request = new AbortController();
    const timeout = AbortSignal.timeout(Math.max(1, Math.min(timeoutMs, deadline - this.now())));
    const signal = AbortSignal.any([request.signal, timeout, ...(caller ? [caller] : [])]);
    this.#requests.set(request, row);
    const start = performance.now();
    const latency = () => Math.round(performance.now() - start);

    try {
      signal.throwIfAborted();

      const statusCode = await send({
        url: decryptSecret(secretsKey, row.url_encrypted),
        authType: row.auth_type,
        secret: row.secret_encrypted ? decryptSecret(secretsKey, row.secret_encrypted) : "",
        signatureHeader: row.signature_header,
        body,
        signal,
      });

      return {
        statusCode,
        latencyMs: latency(),
        error: statusCode >= 200 && statusCode < 300 ? null : "HTTP " + statusCode,
      };
    } catch {
      if (request.signal.aborted || caller?.aborted) return;

      return { statusCode: null, latencyMs: latency(), error: timeout.aborted ? "Timed out" : "Delivery failed" };
    } finally {
      this.#requests.delete(request);
    }
  }
}
