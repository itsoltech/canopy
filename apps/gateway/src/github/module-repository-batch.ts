import { createHash } from "node:crypto";
import { Code, ConnectError } from "@connectrpc/connect";
import { isJsonObject, listOf, objectsOf, str, type JsonObject } from "@canopy/domain/json";
import { GitHubBusy, type GitHubPriority } from "./api-admission.ts";
import {
  GitHubHttpFailure,
  githubDiagnosticReason,
  graphErrorType,
  repositoryDenied,
  repositoryGraphError,
} from "./http-failure.ts";
import type { GitHubClient, GitHubVariableValue } from "./client.ts";
import type { AccountRow } from "./records.ts";
import type { CachePayloadVersion } from "./store-cache.ts";

export interface BatchRepository {
  repositoryId: string;
  repositoryName: string;
  variables?: Readonly<Record<string, GitHubVariableValue>>;
  /** Check the live repository mapping and the audience's grant. */
  authorize: () => Promise<void>;
}

/** All query syntax is gateway-owned. Each repository binds its own values to numbered variables. */
export interface RepositoryBatch {
  accountId: string;
  accessRevision: bigint;
  scopeKey: string;
  repositories: readonly BatchRepository[];
  fields: string;
  variableTypes?: Readonly<
    Record<string, "String" | "String!" | "Int!" | "ID!" | "[PullRequestState!]" | "[IssueState!]" | "IssueFilters">
  >;
  operation?: string;
  priority?: GitHubPriority;
  signal: AbortSignal;
  deadline?: number;
  ttl?: number;
  force?: boolean;
}

export type RepositoryBatchResult =
  | { ok: true; source: CachePayloadVersion; verifiedAt: number }
  | { ok: false; error: Error };

interface Slice {
  repo: BatchRepository;
  index: number;
  key: string;
  lease: string;
  fence: ReturnType<GitHubClient["memory"]["capture"]>;
}

class BatchAuthorizationError extends Error {
  constructor(
    readonly slice: Slice,
    override readonly cause: Error,
  ) {
    super("Repository authorization changed.");
  }
}

function deniedSlice(slice: Slice, cause: unknown): never {
  throw new BatchAuthorizationError(slice, cause instanceof Error ? cause : new GitHubHttpFailure(403, 0));
}

export function repositoryBatchKey(request: RepositoryBatch, repo: BatchRepository) {
  const shape = [
    request.scopeKey,
    request.operation,
    request.fields,
    request.variableTypes,
    repo.repositoryName.toLowerCase(),
    repo.variables,
  ];

  const hash = createHash("sha256").update(JSON.stringify(shape)).digest("base64url");

  return `repo:${repo.repositoryId}:module:${hash}`;
}

function document(request: RepositoryBatch, slices: Slice[]) {
  const variables: Record<string, GitHubVariableValue> = {};
  const declarations: string[] = [];
  const types = Object.entries(request.variableTypes ?? {});

  const fields = slices.map(({ repo }, i) => {
    const [owner = "", name = ""] = repo.repositoryName.split("/");
    variables[`owner${i}`] = owner;
    variables[`name${i}`] = name;
    declarations.push(`$owner${i}:String!`, `$name${i}:String!`);

    for (const [key, type] of types) {
      declarations.push(`$${key}${i}:${type}`);
      const value = repo.variables?.[key];

      if (value !== undefined) variables[`${key}${i}`] = value;
    }

    const projection = request.fields.replace(/\$(\w+)/g, (_, key: string) => `$${key}${i}`);
    const alias = aliasName(request, i);

    return `${alias}:repository(owner:$owner${i},name:$name${i}){databaseId nameWithOwner ${projection}}`;
  });

  const operation = request.operation ?? "CanopyModuleRepositories";

  return {
    query: `query ${operation}(${declarations}){rateLimit{cost remaining resetAt} ${fields.join(" ")}}`,
    variables,
  };
}

function aliasName(request: RepositoryBatch, index: number) {
  return `${request.operation === "CanopyLinkedPullRequests" ? "pr" : "r"}${index}`;
}

function envelope(
  request: RepositoryBatch,
  slice: Slice,
  response: JsonObject,
  i: number,
  limited?: GitHubHttpFailure,
): JsonObject {
  const data = response["data"];
  const alias = aliasName(request, i);
  const errors = objectsOf(response["errors"]);
  const denial = repositoryGraphError(errors, alias);

  if (denial) throw denial;
  const repository = isJsonObject(data) ? data[alias] : undefined;

  if (
    limited &&
    errors.some((error) => {
      const path = listOf(error["path"]);

      return (
        graphErrorType(error) === "RATE_LIMITED" &&
        (path[0] === alias || (!isJsonObject(repository) && path.length === 0))
      );
    })
  )
    throw limited;

  if (!isJsonObject(repository)) {
    if (repository === null && !errors.length) throw new GitHubHttpFailure(404, 0);
    throw new GitHubHttpFailure(200, 0, undefined, "invalid_response");
  }

  const name = repository["nameWithOwner"];

  if (
    String(repository["databaseId"]) !== slice.repo.repositoryId ||
    (str(name).toLowerCase() !== slice.repo.repositoryName.toLowerCase() &&
      !(name === undefined && request.operation === "CanopyLinkedPullRequests"))
  )
    throw new GitHubHttpFailure(403, 0, undefined, "repository_identity_changed");

  const partial = errors.flatMap((error) => {
    const path = listOf(error["path"]);

    if (path.length && path[0] !== alias) return [];

    // Only the affected field path is needed downstream. A nested or unlocated failure is not proof of denial.
    return [{ type: "FIELD_UNAVAILABLE", path: path.length ? ["repository", ...path.slice(1)] : [] }];
  });

  return { data: { repository }, ...(partial.length && { errors: partial }) };
}

function exceedsComplexity(response: JsonObject) {
  return objectsOf(response["errors"]).some(
    (error) =>
      ["MAX_NODE_LIMIT_EXCEEDED", "QUERY_TOO_COMPLEX", "EXCESSIVE_COMPLEXITY"].includes(graphErrorType(error)) ||
      /query complexity|maximum node limit|exceeds the .*node limit/i.test(str(error["message"])),
  );
}

function failure(cause: unknown): RepositoryBatchResult {
  return { ok: false, error: cause instanceof Error ? cause : new GitHubHttpFailure(503, 0) };
}

/** Results align with repositories in input order. Leases exist for every miss before HTTP dispatch. */
export async function readRepositoryBatch(
  client: GitHubClient,
  request: RepositoryBatch,
): Promise<RepositoryBatchResult[]> {
  const { access } = client;
  const { row } = await access.token(request.accountId);

  if (row.revision !== request.accessRevision)
    throw new ConnectError("Repository access changed.", Code.FailedPrecondition);
  const results: RepositoryBatchResult[] = [];

  const all = request.repositories.map((repo, index) => ({
    repo,
    index,
    key: repositoryBatchKey(request, repo),
    lease: Bun.randomUUIDv7(),
    fence: client.memory.capture(access.owner, row.id, repo),
  }));

  try {
    for (let offset = 0; offset < all.length; offset += 4) {
      request.signal.throwIfAborted();
      const slices = all.slice(offset, offset + 4);

      try {
        const misses: Slice[] = [];

        for (const slice of slices) {
          try {
            const hit = await prepare(client, request, row, slice);

            if (hit) results[slice.index] = hit;
            else misses.push(slice);
          } catch (cause) {
            results[slice.index] = failure(cause);
          }
        }

        if (misses.length) await fetchSlices(client, request, row, misses, results);
      } finally {
        await Promise.all(
          slices.map(async (slice) => {
            await access.run((s) => s.cacheRelease(row, slice.key, slice.lease));
          }),
        );
      }

      const failed = slices
        .map((s) => results[s.index])
        .find(
          (r) =>
            r &&
            !r.ok &&
            ["rate_limited", "upstream_unavailable", "deadline_exceeded"].includes(githubDiagnosticReason(r.error)),
        );

      if (failed) {
        while (results.length < request.repositories.length) results.push(failed);
        break;
      }
    }

    await access.validate(row);
    await Promise.all(
      all.map(async (slice) => {
        if (!results[slice.index]?.ok) return;

        try {
          await slice.repo.authorize();
        } catch (cause) {
          results[slice.index] = failure(cause);
        }
      }),
    );
    request.signal.throwIfAborted();

    for (const slice of all) {
      if (results[slice.index]?.ok && !slice.fence.current())
        results[slice.index] = failure(new ConnectError("Repository access changed.", Code.PermissionDenied));
    }

    return results;
  } finally {
    for (const slice of all) slice.fence.release();
  }
}

async function prepare(client: GitHubClient, request: RepositoryBatch, row: AccountRow, slice: Slice) {
  const { access } = client;
  await slice.repo.authorize();
  request.signal.throwIfAborted();
  const cached = await client.cached(row, slice.key);
  slice.fence.check();

  if (!request.force && cached?.payload && +new Date(cached.expires_at) > access.http.now()) {
    return {
      ok: true as const,
      source: { key: slice.key, payload: cached.payload, generation: cached.generation },
      verifiedAt: +new Date(cached.verified_at ?? 0),
    };
  }

  const claim = await access.run((s) => {
    request.signal.throwIfAborted();
    slice.fence.check();

    return s.cacheClaim(row, slice.key, slice.lease);
  });

  if (!claim.length) throw new GitHubBusy();

  return undefined;
}

async function fetchSlices(
  client: GitHubClient,
  request: RepositoryBatch,
  row: AccountRow,
  slices: Slice[],
  results: RepositoryBatchResult[],
) {
  try {
    let limited: GitHubHttpFailure | undefined;

    const response = await client.readUncached(
      row.id,
      {
        path: "/graphql",
        ...document(request, slices),
        onGraphRateLimit: (failure) => {
          limited = failure;
        },
        priority: request.priority ?? "listFirstPage",
        ...(request.deadline !== undefined && { deadline: request.deadline }),
        authorize: async () => {
          await Promise.all(
            slices.map(async (slice) => {
              try {
                await slice.repo.authorize();
              } catch (cause) {
                deniedSlice(slice, cause);
              }
            }),
          );
          await client.access.validate(row);
        },
        checkFence: () => {
          for (const slice of slices) {
            try {
              slice.fence.check();
            } catch (cause) {
              deniedSlice(slice, cause);
            }
          }
        },
      },
      request.signal,
    );

    if (exceedsComplexity(response)) throw new GitHubHttpFailure(200, 0, undefined, "response_too_large");

    for (const [i, slice] of slices.entries()) {
      try {
        const payload = envelope(request, slice, response, i, limited);
        results[slice.index] = await persist(client, request, row, slice, payload);
      } catch (cause) {
        if (repositoryDenied(githubDiagnosticReason(cause)) && slice.fence.current())
          await client.invalidateRepository(row.id, slice.repo);
        results[slice.index] = failure(cause);
      }
    }
  } catch (cause) {
    if (cause instanceof BatchAuthorizationError) {
      results[cause.slice.index] = failure(cause.cause);
      const siblings = slices.filter((slice) => slice !== cause.slice);

      if (siblings.length) await fetchSlices(client, request, row, siblings, results);
    } else if (slices.length > 1 && githubDiagnosticReason(cause) === "response_too_large") {
      const mid = Math.ceil(slices.length / 2);
      await fetchSlices(client, request, row, slices.slice(0, mid), results);
      await fetchSlices(client, request, row, slices.slice(mid), results);
    } else {
      for (const slice of slices) results[slice.index] = failure(cause);

      // An HTTP denial of the entire query is attributable only when exactly one repository was queried.
      if (slices.length === 1 && cause instanceof GitHubHttpFailure && repositoryDenied(cause.reason))
        await client.invalidateRepository(row.id, slices[0]!.repo);
    }
  }
}

async function persist(
  client: GitHubClient,
  request: RepositoryBatch,
  row: AccountRow,
  slice: Slice,
  payload: JsonObject,
): Promise<RepositoryBatchResult> {
  const { access } = client;
  await slice.repo.authorize();
  await access.run((s) => s.cachePrune(row.owner_user_id, Buffer.byteLength(JSON.stringify(payload))));
  const verifiedAt = access.http.now();

  const saved = await access.run((s) => {
    request.signal.throwIfAborted();
    slice.fence.check();

    return s.cacheFinish(row, slice.key, slice.lease, payload, "", verifiedAt, request.ttl ?? 30_000);
  });

  if (!saved.length) throw new ConnectError("Repository access changed.", Code.FailedPrecondition);
  const cached = await client.cached(row, slice.key);
  slice.fence.check();

  if (!cached?.payload) throw new ConnectError("Repository access changed.", Code.FailedPrecondition);

  return { ok: true, source: { key: slice.key, generation: cached.generation, payload: cached.payload }, verifiedAt };
}
