import { create, toJsonString, type MessageInitShape } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { github } from "@canopy/contracts";
import { readScope, type ReadScope } from "./read-scope.ts";
import { ContextFile } from "./context-file.ts";
import { contextChanges } from "./files.ts";
import { reviewThreads } from "./review-threads.ts";
import { timeline } from "./timeline-query.ts";
import { checks } from "./checks.ts";

function pageScope(
  scope: ReadScope,
  kind: string,
  fields: MessageInitShape<typeof github.PullRequestPageRequestSchema> = {},
) {
  return readScope(
    scope.prs,
    create(github.PullRequestPageRequestSchema, {
      pullRequestId: scope.pr.id,
      headSha: scope.head,
      baseSha: scope.snapshot.baseSha,
      ...fields,
    }),
    kind,
  );
}

async function contextFiles(scope: ReadScope, request: github.PreparePullRequestContextRequest, file: ContextFile) {
  const selected: string[] = [];
  const paths = new Set(request.paths);
  const targeted = request.action === "findings" && request.findingIds.length > 0;

  for await (const { file: f, patch } of contextChanges(scope)) {
    const include = !paths.size || paths.has(f.path);

    if (targeted && !include) continue;
    file.add(
      `file:${f.path}`,
      JSON.stringify({
        path: f.path,
        previousPath: f.previousPath,
        state: f.state,
        additions: f.additions,
        deletions: f.deletions,
      }),
    );

    if (!include || selected.length >= 20) continue;
    selected.push(f.path);

    if (f.patchState === "available") file.add(`patch:${f.path}`, patch, true);
    else file.omissions.push(`${f.path}: ${f.patchState}`);

    if (targeted && paths.size && selected.length === paths.size) break;
  }

  for (const path of paths) if (!selected.includes(path)) file.omissions.push(`${path}: unavailable`);

  if (scope.snapshot.files > selected.length)
    file.omissions.push(`diffs: ${scope.snapshot.files - selected.length} files not selected`);
}

function addFinding(file: ContextFile, thread: github.PullRequestReviewThread, limit: number) {
  const comments = thread.comments.slice(0, limit);

  while (comments.length) {
    const text = toJsonString(
      github.PullRequestReviewThreadSchema,
      create(github.PullRequestReviewThreadSchema, { ...thread, comments, repliesCursor: "" }),
    );

    if (file.tryAdd(thread.id, text)) break;
    comments.pop();
  }

  if (!comments.length) file.omissions.push(`${thread.id}: comment or size limit`);
  else if (comments.length < thread.comments.length || thread.repliesCursor)
    file.omissions.push(`${thread.id}: more replies not loaded`);

  return comments.length;
}

async function contextFindings(scope: ReadScope, request: github.PreparePullRequestContextRequest, file: ContextFile) {
  const resources = request.findingIds.length ? [...new Set(request.findingIds)] : [""];
  let remaining = 20;
  let reserved = resources.length;

  for (const resourceId of resources) {
    reserved--;
    const reviews = await reviewThreads(await pageScope(scope, "reviews", { resourceId, refresh: !!resourceId }));

    if (
      resourceId &&
      (reviews.page?.stale || reviews.page?.completeness !== "complete" || reviews.threads[0]?.id !== resourceId)
    )
      throw new ConnectError("Review unavailable. Refresh the pull request.", Code.FailedPrecondition);

    for (const thread of reviews.threads) {
      if (!resourceId && thread.resolved) continue;
      const count = addFinding(file, thread, remaining - reserved);

      if (resourceId && !count)
        throw new ConnectError("Review exceeds the context limit. Choose fewer findings.", Code.ResourceExhausted);
      remaining -= count;
    }

    if (reviews.page?.nextCursor) file.omissions.push("more review threads: not loaded");
  }

  if (request.findingIds.length) return;
  const failed = await checks(await pageScope(scope, "checks"));

  for (const check of failed.checks
    .filter((c) => ["failure", "timed_out", "action_required"].includes(c.state))
    .slice(0, remaining))
    file.add(
      check.nodeId || check.name,
      JSON.stringify({ name: check.name, state: check.state, sha: check.headSha, output: check.output }),
    );

  if (failed.page?.nextCursor || remaining === 0) file.omissions.push("additional findings: not loaded");
}

export async function contextContent(
  scope: ReadScope,
  request: github.PreparePullRequestContextRequest,
  file: ContextFile,
) {
  if (request.action === "findings") await contextFindings(scope, request, file);
  file.add("description", scope.snapshot.body);

  if (request.action === "question") return;
  await contextFiles(scope, request, file);

  if (request.action === "findings") return;
  const recent = await timeline(await pageScope(scope, "timeline", { kind: "review" }));

  for (const entry of recent.items.slice(0, 20))
    if (entry.content.value)
      file.add(entry.content.value.id, toJsonString(github.PullRequestTimelineEntrySchema, entry.content.value));

  if (recent.page?.nextCursor || recent.items.length > 20) file.omissions.push("older reviews: not loaded");
}
