import { create, equals, fromJsonString, toJsonString } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { github } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Cause, Effect, Exit } from "effect";
import { runDatabase } from "../database-runner.ts";
import { queryFamily, queryRpc } from "../diagnostics/query-context.ts";
import { ownerModuleEnabled, moduleDisabledMessage } from "../store/module-access.ts";
import { withSqlTransaction } from "../store/transaction.ts";
import { nextAcceptance } from "./acceptance-criteria.ts";
import { acceptanceArtifacts, acceptanceChecks, verifyCheckPages } from "./acceptance-sources.ts";
import type { GitHubPullRequests } from "./pull-requests.ts";
import { uuid } from "./records.ts";
import { GitHubStore } from "./store.ts";
import type { AcceptanceRecord, AcceptanceScope } from "./store-acceptance.ts";

const PAGE_SIZE = 5;

function decode(record: AcceptanceRecord) {
  const revision = fromJsonString(github.AcceptanceRevisionSchema, record.payload);
  revision.revision = record.revision;
  revision.recordedAt = timestampFromDate(record.createdAt);

  return revision;
}

function syncRevision(
  scope: AcceptanceScope,
  request: github.SyncPullRequestAcceptanceRequest,
  results: Awaited<ReturnType<typeof acceptanceChecks>>,
  signal: AbortSignal,
) {
  return Effect.gen(function* () {
    const store = yield* GitHubStore;

    if (!(yield* ownerModuleEnabled(scope.owner, "threads")))
      return yield* Effect.fail(new ConnectError(moduleDisabledMessage("threads"), Code.FailedPrecondition));

    const [last] = yield* store.prAcceptanceHistory(scope, 0n, 1);
    const previous = last ? decode(last) : create(github.AcceptanceRevisionSchema, { headSha: scope.head });
    yield* verifyCheckPages(scope, results.pages);

    const refs = previous.criteria.flatMap(({ evidence }) => (evidence.case === "artifact" ? [evidence.value] : []));
    const edit = request.change.case === "save" && request.change.value;

    if (edit && edit.evidence.case === "artifact") refs.push(edit.evidence.value);

    const artifacts = yield* acceptanceArtifacts(scope, refs);
    const { checks, incomplete } = results;

    let current = yield* Effect.try({
      try: () => nextAcceptance(previous, request, { checks, artifacts, incomplete, superseded: !!last?.superseded }),
      catch: (cause) => ConnectError.from(cause),
    });

    if (signal.aborted) return yield* Effect.fail(new ConnectError("Request cancelled.", Code.Canceled));

    if (!equals(github.AcceptanceRevisionSchema, current, previous)) {
      // Revision and timestamp are assigned by the database.
      current.revision = 0n;
      delete current.recordedAt;
      const payload = toJsonString(github.AcceptanceRevisionSchema, current);
      current = decode(yield* store.prAcceptanceAppend(scope, previous.revision, payload));
    }

    const before =
      request.beforeRevision && request.beforeRevision < current.revision ? request.beforeRevision : current.revision;

    const rows = before > 1n ? yield* store.prAcceptanceHistory(scope, before, PAGE_SIZE + 1) : [];
    const history = rows.slice(0, PAGE_SIZE).map(decode);

    return create(github.PullRequestAcceptanceSchema, {
      current,
      history,
      nextBeforeRevision: rows.length > PAGE_SIZE ? history[PAGE_SIZE - 1]!.revision : 0n,
      checks: [...checks.values()],
      checksIncomplete: incomplete,
    });
  });
}

/** Refresh outside the transaction. Recheck the link, account, head, pages and publications inside it. */
export async function syncPullRequestAcceptance(
  prs: GitHubPullRequests,
  owner: string,
  request: github.SyncPullRequestAcceptanceRequest,
  signal: AbortSignal,
) {
  const { threadId: thread, pullRequestId: pr, accountId: account, accessRevision, headSha: head } = request;

  if (!uuid(thread) || !uuid(pr) || !uuid(account) || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(head))
    throw new ConnectError("Pull request unavailable. Open it from the thread.", Code.InvalidArgument);

  const { run, runtime } = prs.accounts;
  const row = await run((s) => s.prAcceptanceLink(owner, thread, pr));
  const refresh = request.refresh || Boolean(request.change.case);
  const snapshot = await prs.load(row.repository_name, row.number, refresh, false, true);

  if (
    snapshot.stale ||
    snapshot.summary?.ref?.id !== pr ||
    snapshot.summary.headSha !== head ||
    snapshot.accountId !== account ||
    snapshot.accessRevision !== accessRevision
  )
    throw new ConnectError(
      "The pull request changed. Refresh it before reviewing the evidence.",
      Code.FailedPrecondition,
    );

  const scope = { owner, thread, pr, account, accessRevision, head, now: () => prs.accounts.http.now() };
  const results = await acceptanceChecks(prs, scope, snapshot, refresh, signal);
  const action = withSqlTransaction(syncRevision(scope, request, results, signal));
  const result = await runDatabase(runtime, Effect.exit(action.pipe(queryFamily("github.pull_requests"), queryRpc)));

  if (Exit.isFailure(result)) throw Cause.squash(result.cause);

  return result.value;
}
