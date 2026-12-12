import { test, expect } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Code, ConnectError } from "@connectrpc/connect";
import { mutationRequest } from "@canopy/domain/github-mutations";
import { openScriptedSqliteTestGateway, startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { githubBrowser } from "./support/github-pr.ts";
import { linkedRead, readBase, readHead } from "./support/github-read.ts";
import { ReviewGraph } from "./support/github-review-graph.ts";
import { mutationFixture } from "./support/github-mutations.ts";

const afterPush = "c".repeat(40);
const path = "src/safe.ts";
const patch = "@@ -8 +8 @@\n-first\n+third";
const file = { filename: path, patch, status: "modified", additions: 1, deletions: 1, blob_url: "https://github.com/" };

const response = {
  status: "ahead",
  base_commit: { sha: readHead },
  merge_base_commit: { sha: readHead },
  files: [file],
};

const failure = (call: Promise<object>) =>
  call.then(
    () => Code.Unknown,
    (error) => ConnectError.from(error).code,
  );

test("only explicit, current marks survive a restart and pin the aggregate diff across pushes", async () => {
  const directory = await mkdtemp(join(tmpdir(), "canopy-reviewed-"));
  const database = join(directory, "gateway.sqlite");
  const key = randomBytes(32);

  const state = new ReviewGraph();

  const fixture = mutationFixture({
    graph: (query, variables, user) => state.graph(query, variables, user),
    rest: (request) => {
      if (new URL(request.url).pathname === `/repos/itsoltech/canopy/compare/${readHead}...${afterPush}`)
        return Response.json(
          { ...response, ahead_by: 3 },
          { headers: { link: '<https://api.github.com/next>; rel="next"' } },
        );

      return undefined;
    },
  });

  const options = { github: fixture.options };
  let gateway = await openScriptedSqliteTestGateway(database, key, options);

  try {
    const { pr: pullRequestId, account: accountId, thread } = await linkedRead(gateway, fixture);
    const { api } = gateway;
    const { accessRevision } = await api.getPullRequest({ pullRequestId });
    const target = { pullRequestId, headSha: readHead, baseSha: readBase };
    const mark = { ...target, accountId, accessRevision };
    const files = { ...target, sinceReview: true };

    expect((await api.listPullRequestFiles(files)).comparisonState).toBe("first");
    expect((await api.listPullRequestFiles(target)).reviewedSha).toBe("");
    expect(await failure(api.markPullRequestReviewed({ ...mark, accessRevision: accessRevision + 1n }))).toBe(
      Code.FailedPrecondition,
    );
    expect((await api.markPullRequestReviewed(mark)).reviewedSha).toBe(readHead);
    expect((await api.listPullRequestFiles(files)).comparisonState).toBe("unchanged");

    const links = await api.listThreadPullRequests({ threadId: thread });

    const other = await api.linkThreadPullRequest({
      threadId: thread,
      expectedRevision: links.revision,
      url: "https://github.com/itsoltech/canopy/pull/43",
    });

    const otherId = other.links.find((l) => l.summary?.ref?.number === 43)?.summary?.ref?.id;
    expect(otherId).toBeTruthy();
    expect((await api.listPullRequestFiles({ ...files, pullRequestId: otherId! })).comparisonState).toBe("first");
    const browser = githubBrowser();
    await api.getPullRequestReviewDraft(target, browser);
    state.head = "d".repeat(40);
    fixture.head(state.head);
    await api.refreshPullRequest({ pullRequestId });
    const draft = await api.getPullRequestReviewDraft({ ...target, headSha: state.head }, browser);
    expect(draft.page?.headSha).toBe(state.head);
    expect(await failure(api.markPullRequestReviewed({ ...mark, expectedReviewedSha: readHead }))).toBe(
      Code.FailedPrecondition,
    );

    await gateway.close();
    gateway = await openScriptedSqliteTestGateway(database, key, options, gateway);
    state.head = afterPush;
    fixture.head(afterPush);
    const restarted = gateway.api;
    const snapshot = await restarted.refreshPullRequest({ pullRequestId });
    const comparison = { ...files, headSha: afterPush };
    const page = await restarted.listPullRequestFiles(comparison);
    expect(page.reviewedSha).toBe(readHead);
    expect(page.comparisonState).toBe("compared");
    expect(page.page?.nextCursor).toBe("");
    expect(page.files.map((f) => [f.path, f.sourcePage, f.viewerViewedState])).toEqual([[path, 0, "UNVIEWED"]]);
    const diff = { ...comparison, reviewedSha: readHead, path, resourceId: "0" };
    expect((await restarted.getPullRequestDiff(diff)).patch).toBe(patch);
    expect(await failure(restarted.getPullRequestDiff({ ...diff, reviewedSha: readBase }))).toBe(
      Code.FailedPrecondition,
    );
    expect(await failure(restarted.listPullRequestFiles({ ...comparison, commitSha: readHead }))).toBe(
      Code.InvalidArgument,
    );
    const ordinary = await restarted.getPullRequestDiff({ ...target, headSha: afterPush, path, resourceId: "1" });
    expect(ordinary.patch).toBe("@@ -1 +1 @@\n-old\n+new");

    const comment = mutationRequest(snapshot, crypto.randomUUID(), "add_review_comment", {
      path,
      side: "RIGHT",
      line: 1,
      body: "Check this",
      sourcePage: page.files[0]!.sourcePage,
      commitSha: afterPush,
    });

    expect(await failure(restarted.addPullRequestReviewComment(comment, githubBrowser()))).toBe(Code.InvalidArgument);
    const latest = { ...mark, headSha: afterPush };
    expect(await failure(restarted.markPullRequestReviewed(latest))).toBe(Code.Aborted);
    expect((await restarted.markPullRequestReviewed({ ...latest, expectedReviewedSha: readHead })).reviewedSha).toBe(
      afterPush,
    );
    expect(await failure(restarted.getPullRequestDiff(diff))).toBe(Code.FailedPrecondition);
    expect(fixture.writes).toBe(0);
  } finally {
    await gateway.close();
    await fixture.close();
    await rm(directory, { recursive: true, force: true });
  }
}, 60_000);

test("a missing or rewritten commit never supplies merge-base lines, and file limits stay explicit", async () => {
  const fixture = mutationFixture({
    rest: (request) => {
      const url = new URL(request.url);

      if (!url.pathname.includes("/compare/")) return;

      if (url.pathname.endsWith("1".repeat(40))) return Response.json({ ...response, files: [] });

      if (url.pathname.endsWith(afterPush))
        return Response.json({ ...response, status: "diverged", merge_base_commit: { sha: readBase } });

      if (url.pathname.endsWith("d".repeat(40))) return Response.json({}, { status: 404 });

      if (url.pathname.endsWith("e".repeat(40)))
        return Response.json({
          ...response,
          files: Array.from({ length: 300 }, (_, i) => ({ ...file, filename: `file-${i}` })),
        });

      return Response.json({}, { status: 413 });
    },
  });

  const gateway = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    const { api } = gateway;
    const { pr: pullRequestId, account: accountId } = await linkedRead(gateway, fixture);
    const { accessRevision } = await api.getPullRequest({ pullRequestId });
    await api.markPullRequestReviewed({
      pullRequestId,
      headSha: readHead,
      baseSha: readBase,
      accessRevision,
      accountId,
    });

    async function compare(headSha: string) {
      fixture.head(headSha);
      await api.refreshPullRequest({ pullRequestId });

      return api.listPullRequestFiles({ pullRequestId, headSha, baseSha: readBase, sinceReview: true });
    }

    expect((await compare("1".repeat(40))).comparisonState).toBe("unchanged");
    const rewritten = await compare(afterPush);
    expect(rewritten.comparisonState).toBe("rewritten");
    expect(rewritten.files).toHaveLength(0);
    expect((await compare("d".repeat(40))).comparisonState).toBe("unavailable");
    const many = await compare("e".repeat(40));
    expect(many.page?.completeness).toBe("partial");
    expect(many.files).toHaveLength(300);
    expect(many.page?.nextCursor).toBe("");
    const limited = await compare("f".repeat(40));
    expect(limited.comparisonState).toBe("limited");
    expect(limited.reviewedSha).toBe(readHead);
    fixture.status(403);
    expect(
      await failure(
        api.listPullRequestFiles({ pullRequestId, sinceReview: true, headSha: "f".repeat(40), baseSha: readBase }),
      ),
    ).toBe(Code.PermissionDenied);
  } finally {
    await gateway.close();
    await fixture.close();
  }
}, 60_000);
