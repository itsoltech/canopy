import { Effect, Metric, Option, Schema } from "effect";
import { Code, ConnectError } from "@connectrpc/connect";
import type { GitHubAccess, AccessToken } from "./access.ts";
import { GitHubAdmission } from "./api-admission.ts";
import type { GitHubRead } from "./client.ts";
import { GitHubHttpFailure, graphRateFailure } from "./http-failure.ts";
import { reconnect, type AccountRow } from "./records.ts";
import type { BudgetRow } from "./store-cache.ts";
import { githubMetrics } from "./metrics.ts";

type RateResource = "graphql" | "core" | "search";

function rateResource(read: Pick<GitHubRead, "path" | "query">): RateResource {
  if (read.query) return "graphql";

  return read.path.startsWith("/search/") ? "search" : "core";
}

type Request = Omit<GitHubRead, "key">;

class RetryableTransport extends Error {}

export class GitHubApiRequest {
  constructor(
    readonly access: GitHubAccess,
    readonly admission: GitHubAdmission,
  ) {}

  async read(row: AccountRow, read: Request, etag: string, signal: AbortSignal) {
    const { http } = this.access;

    const checkDeadline = () => {
      signal.throwIfAborted();

      if (read.deadline !== undefined && http.now() >= read.deadline)
        throw new GitHubHttpFailure(408, 0, undefined, "deadline_exceeded");
    };

    if (read.query && !/^\s*(query\b|\{)/.test(read.query))
      throw new ConnectError("Expected a GitHub read query.", Code.InvalidArgument);

    for (let attempt = 0; ; attempt++) {
      checkDeadline();

      try {
        const result = await this.access.authorized(row.id, async (token) => {
          signal.throwIfAborted();

          if (
            token.row.revision !== row.revision &&
            !this.access.rotated(row.id, String(row.revision), String(token.row.revision))
          )
            throw reconnect();
          await read.authorize?.();
          signal.throwIfAborted();

          return this.admission.use(
            this.access.run,
            token.row.github_user_id,
            read.priority ?? (read.background ? "background" : "interactive"),
            signal,
            async () => {
              await this.access.validate(token.row);
              read.checkFence?.();
              checkDeadline();

              return this.#attempt(token, read, etag, signal);
            },
          );
        });

        return { ...result.value, row: result.row };
      } catch (cause) {
        signal.throwIfAborted();

        const transient =
          cause instanceof RetryableTransport ||
          (cause instanceof GitHubHttpFailure && cause.status >= 500 && !cause.retryAt);

        if (!transient) throw cause;

        if (attempt >= 2) throw new GitHubHttpFailure(503, 0);
        const delay = attempt === 0 ? 2_000 : 8_000;

        if (read.deadline !== undefined && http.now() + delay >= read.deadline)
          throw new GitHubHttpFailure(408, 0, undefined, "deadline_exceeded");
        await http.wait(delay, signal);
      }
    }
  }

  async #attempt(token: AccessToken, read: Request, etag: string, signal: AbortSignal) {
    const { row } = token;
    const { http, run } = this.access;
    const resource = rateResource(read);

    const budget =
      resource === "search"
        ? this.admission.searchBudget.read(row.github_user_id, http.now())
        : await run((s) => s.budget(row.github_user_id, resource, http.now()));

    this.#available(
      budget,
      resource,
      read.background || read.priority === "background" || read.priority === "continuation",
    );
    read.checkFence?.();
    signal.throwIfAborted();
    let result;

    try {
      result = await http.detailed(
        read.path,
        {
          method: read.query ? "POST" : "GET",
          signal,
          headers: {
            Authorization: `Bearer ${token.token}`,
            ...(read.query ? { "Content-Type": "application/json" } : etag ? { "If-None-Match": etag } : {}),
          },
          ...(read.query && { body: JSON.stringify({ query: read.query, variables: read.variables }) }),
        },
        [token.token, ...(token.secrets ?? [])],
      );
    } catch (cause) {
      if (cause instanceof GitHubHttpFailure) {
        await this.#account(row, resource, cause.headers, null, budget, cause);
        throw cause;
      }

      signal.throwIfAborted();

      if (cause instanceof Error && cause.name === "TimeoutError")
        throw new GitHubHttpFailure(408, 0, undefined, "deadline_exceeded");

      if (cause instanceof ConnectError) throw cause;
      throw new RetryableTransport();
    }

    const limited = read.query && result.value ? graphRateFailure(result.value, result.headers, http.now()) : undefined;
    await this.#account(row, resource, result.headers, result.value, budget, limited, result.status === 304);

    if (limited) {
      if (!read.onGraphRateLimit) throw limited;
      read.onGraphRateLimit(limited);
    }

    return result;
  }

  #available(budget: BudgetRow, resource: RateResource, background = false) {
    const now = this.access.http.now();
    const retry = Number(new Date(budget.retry_at));

    const exhausted =
      resource === "search"
        ? this.admission.searchBudget.exhausted(budget, background)
        : budget.remaining < budget.limit_count * (background ? 0.2 : 0.05) ||
          budget.used >= (resource === "graphql" ? 1500 : 1000);

    if (retry > now || exhausted)
      throw new GitHubHttpFailure(429, Math.max(retry, exhausted ? Number(new Date(budget.reset_at)) : 0));
  }
  async #account(
    row: AccountRow,
    resource: RateResource,
    headers: Headers,
    value: Schema.JsonObject | null,
    budget: BudgetRow,
    failure?: GitHubHttpFailure,
    notModified = false,
  ) {
    const graph = Schema.decodeUnknownOption(
      Schema.Struct({
        data: Schema.Struct({
          rateLimit: Schema.Struct({ cost: Schema.Number, remaining: Schema.Number, resetAt: Schema.String }),
        }),
      }),
    )(value);

    const rate = Option.getOrUndefined(graph)?.data.rateLimit;

    const number = (name: string) => {
      const header = headers.get(name);
      const value = Number(header);

      return header && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
    };

    const now = this.access.http.now();

    const retry = failure?.retryAt
      ? Math.max(failure.retryAt, now + Math.min(900_000, 60_000 * 2 ** budget.failures) * (0.8 + Math.random() * 0.4))
      : undefined;

    await Effect.runPromise(
      Effect.all([
        Metric.update(githubMetrics.remaining, rate?.remaining ?? number("x-ratelimit-remaining") ?? budget.remaining),
        Metric.update(githubMetrics.backoff, Math.max(0, (retry ?? now) - now)),
      ]),
    );

    const update = {
      cost: rate?.cost ?? (notModified ? 0 : 1),
      remaining: rate?.remaining ?? number("x-ratelimit-remaining"),
      limit: number("x-ratelimit-limit"),
      reset: rate
        ? Date.parse(rate.resetAt)
        : number("x-ratelimit-reset")
          ? Number(headers.get("x-ratelimit-reset")) * 1000
          : undefined,
      retry,
      failed: !!failure?.retryAt,
    };

    if (resource === "search") this.admission.searchBudget.record(row.github_user_id, budget, update, now);
    else await this.access.run((s) => s.budgetRecord(row.github_user_id, resource, update, now));
  }
}
