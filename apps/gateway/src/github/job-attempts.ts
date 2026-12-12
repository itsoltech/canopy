import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { github } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Schema } from "effect";
import type { workflowRun } from "./checks.ts";
import { invalidCursor, type ReadScope } from "./read-scope.ts";

const pageSize = 100;
const maxPages = 30;
const time = Schema.optional(Schema.NullOr(Schema.String));

// Keep only metadata. Steps, runner details and logs are unnecessary for grouping attempts.
const pageSchema = Schema.Struct({
  total_count: Schema.Number,
  jobs: Schema.Array(
    Schema.Struct({
      id: Schema.Number,
      run_id: Schema.Number,
      run_attempt: Schema.Number,
      head_sha: Schema.String,
      name: Schema.String,
      status: Schema.String,
      conclusion: Schema.NullOr(Schema.String),
      started_at: time,
      completed_at: time,
    }),
  ),
});

function timestamp(value: string | null | undefined) {
  if (!value || !Number.isFinite(Date.parse(value))) return undefined;

  return timestampFromDate(new Date(value));
}

/** The all-jobs endpoint includes only actual executions, including partial re-runs. */
export async function jobAttempts(scope: ReadScope, run: typeof workflowRun.Type, checkFence: () => void) {
  const { request, head, pr, row, prs } = scope;

  if (!head || request.headSha !== head || scope.snapshot.stale)
    throw new ConnectError("Refresh this pull request to see job attempts.", Code.FailedPrecondition);

  const [index = 1, attempt = run.run_attempt, count] = scope.position ? scope.position.split(":").map(Number) : [];

  if (!Number.isInteger(index) || index < 1 || index > maxPages || attempt !== run.run_attempt) throw invalidCursor();

  const result = await prs.client.read(
    row.id,
    {
      key: `attempts:${pr.repository_id}:${pr.number}:${head}:${run.id}:${attempt}:${index}`,
      path: `${scope.root}/actions/runs/${run.id}/jobs?filter=all&per_page=${pageSize}&page=${index}`,
      repoScope: scope.repoScope,
      ttl: 15_000,
      authorize: scope.validateAccess,
      checkFence,
      project: async (value) => {
        const list = Schema.decodeUnknownSync(pageSchema)(value);

        if (
          !Number.isSafeInteger(list.total_count) ||
          list.total_count < 0 ||
          list.jobs.length > pageSize ||
          list.jobs.some(
            (j) =>
              !Number.isSafeInteger(j.id) ||
              j.id <= 0 ||
              j.run_id !== run.id ||
              j.head_sha !== head ||
              !Number.isInteger(j.run_attempt) ||
              j.run_attempt < 1 ||
              j.run_attempt > attempt,
          )
        )
          throw invalidCursor();

        return Schema.decodeUnknownSync(Schema.JsonObject)(list);
      },
    },
    request.refresh,
  );

  const { jobs, total_count: total } = Schema.decodeUnknownSync(pageSchema)(result.payload);

  if (count !== undefined && count !== total) throw invalidCursor();
  const next = index * pageSize < total && index < maxPages;

  const partial =
    jobs.length !== Math.min(pageSize, total - (index - 1) * pageSize) || (!next && index * pageSize < total);

  const url = `https://github.com/${pr.repository_name}/actions/runs/${run.id}`;

  return create(github.PullRequestJobsPageSchema, {
    includesAttempts: true,
    run: {
      id: String(run.id),
      attempt,
      name: run.name ?? "Workflow run",
      state: (run.conclusion || run.status || "unknown").toLowerCase(),
      headSha: head,
    },
    jobs: jobs.map((j) => ({
      id: String(j.id),
      runId: String(run.id),
      attempt: j.run_attempt,
      name: j.name,
      state: (j.conclusion || j.status).toLowerCase(),
      headSha: head,
      url: `${url}/job/${j.id}`,
      attemptUrl: `${url}/attempts/${j.run_attempt}`,
      startedAt: timestamp(j.started_at),
      completedAt: timestamp(j.completed_at),
    })),
    page: scope.page(next ? `${index + 1}:${attempt}:${total}` : "", partial),
  });
}
