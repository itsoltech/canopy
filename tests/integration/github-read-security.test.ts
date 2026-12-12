import { GitHubAccounts } from "../../apps/gateway/src/github/index.ts";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { dockerAvailable } from "@canopy/db/testing";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { create, toJsonString } from "@bufbuild/protobuf";
import { github } from "@canopy/contracts";
import { fixComparison, FixIndex, FixReview } from "@canopy/client-state/github-fixes";
import { readScope } from "../../apps/gateway/src/github/read-scope.ts";
import { timeline } from "../../apps/gateway/src/github/timeline-query.ts";
import { GatewayStore } from "@canopy/gateway/store";
import { eventually, startTestGateway, type TestGateway } from "./support/gateway.ts";
import { linkedRead, readFixture, readHead, readBase } from "./support/github-read.ts";

describe.skipIf(!dockerAvailable)("GitHub full-read security and composer handoff", () => {
  let retryJobCompleted = false;

  const fixture = readFixture(
    (query, variables) => {
      if (query.startsWith("query CanopyReviewReplies") && variables["id"] === "THREAD_FOREIGN")
        return Response.json({
          data: {
            node: {
              id: "THREAD_FOREIGN",
              path: "src/safe.ts",
              line: 3,
              isResolved: false,
              isOutdated: false,
              pullRequest: { id: "PR_other" },
              comments: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
            },
          },
        });

      return undefined;
    },
    (request) => {
      const path = new URL(request.url).pathname;

      if (path.endsWith("/pulls/42/commits"))
        return Response.json([
          { sha: "c".repeat(40), commit: { message: "Example\n\nCanopy-Finding: THREAD_0\nMore prose", author: null } },
          {
            sha: readHead,
            commit: {
              message:
                "Handle empty input\n\nCanopy-Finding: THREAD_91\nCanopy-Finding: THREAD_91\nSigned-off-by: Reviewer",
              author: null,
            },
          },
        ]);
      const run = /\/actions\/runs\/(123|124)$/.exec(path);

      if (run)
        return Response.json({
          id: Number(run[1]),
          head_sha: readHead,
          run_attempt: 1,
          repository: { id: 777 },
          pull_requests: [],
        });

      const job = /\/actions\/jobs\/(123|124)0$/.exec(path);

      if (job) {
        const runId = Number(job[1]);
        const id = runId * 10;
        const completed = runId === 124 || retryJobCompleted;

        return Response.json({
          id,
          run_id: runId,
          run_attempt: 1,
          head_sha: readHead,
          status: completed ? "completed" : "in_progress",
          conclusion: completed ? "success" : null,
          name: "Workflow job",
          html_url: `https://github.com/itsoltech/canopy/actions/runs/${runId}/job/${id}`,
        });
      }

      return undefined;
    },
  );

  let gw: TestGateway;
  let pr: string;
  let thread: string;
  let storageCalls = 0;
  let storageAuthorized = false;

  const injectedFetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = new URL(String(input));

      if (url.hostname === "productionresultssa1.blob.core.windows.net") {
        storageCalls++;
        const headers = new Headers(init?.headers);
        storageAuthorized ||= headers.has("authorization") || headers.has("cookie");
        expect(init?.redirect).toBe("manual");
        expect(init?.credentials).toBe("omit");

        return new Response("Storage log\n");
      }

      return fixture.options.fetch!(input, init);
    },
    { preconnect: fetch.preconnect },
  );

  beforeAll(async () => {
    gw = await startTestGateway({ github: { ...fixture.options, fetch: injectedFetch } });
    ({ pr, thread } = await linkedRead(gw, fixture));
  }, 60_000);
  afterAll(async () => {
    await gw?.close();
    await fixture.close();
  });

  test("reads jobs and logs for a PR check when GitHub omits the run's PR list", async () => {
    const jobs = await gw.api.listPullRequestCheckJobs({ pullRequestId: pr, resourceId: "123" });
    expect(jobs.run?.id).toBe("123");
    expect(jobs.jobs[0]?.id).toBe("1");
    const log = await gw.api.getPullRequestJobLog({ pullRequestId: pr, resourceId: "1" });
    expect(log.text).toContain("fixture log line");
  });

  test("an explicit log retry sees a newly completed job before its cached status expires", async () => {
    const request = { pullRequestId: pr, resourceId: "1230" };
    const running = await gw.api.getPullRequestJobLog(request);
    expect(running.text).toBe("");
    expect(running.page?.detail).toContain("after this job finishes");

    retryJobCompleted = true;
    const finished = await gw.api.getPullRequestJobLog({ ...request, refresh: true });
    expect(finished.text).toContain("fixture log line");
  });

  test("denies an unlisted run and its job log even if the repository and SHA match", async () => {
    const jobs = gw.api.listPullRequestCheckJobs({ pullRequestId: pr, resourceId: "124" });
    const log = gw.api.getPullRequestJobLog({ pullRequestId: pr, resourceId: "1240" });
    const errors = await Promise.allSettled([jobs, log]);
    expect(errors.map((r) => (r.status === "rejected" ? ConnectError.from(r.reason).code : "allowed"))).toEqual([
      Code.NotFound,
      Code.NotFound,
    ]);
    expect(fixture.counts.has("/repos/itsoltech/canopy/actions/runs/124/attempts/1/jobs")).toBe(false);
    expect(fixture.counts.has("/repos/itsoltech/canopy/actions/jobs/1240/logs")).toBe(false);
  });

  test("redacts secrets and terminal controls before cache and pages logs within 64 KiB/1000 lines", async () => {
    const page = await gw.api.getPullRequestJobLog({ pullRequestId: pr, resourceId: "1" });
    expect(page.text).not.toContain("\u001b");
    expect(page.text).not.toContain("private-value");
    expect(page.text).toContain("[redacted]");
    expect(Buffer.byteLength(page.text)).toBeLessThanOrEqual(65_536);
    expect(page.text.split("\n").length).toBeLessThanOrEqual(1001);
    let cursor = page.page!.nextCursor;
    let pages = 1;

    while (cursor) {
      const next = await gw.api.getPullRequestJobLog({ pullRequestId: pr, resourceId: "1", cursor });
      expect(Buffer.byteLength(next.text)).toBeLessThanOrEqual(65_536);
      expect(fixture.secrets.some((s) => next.text.includes(s))).toBe(false);
      cursor = next.page?.nextCursor ?? "";
      pages++;
    }

    expect(pages).toBeGreaterThan(2);

    const cache = await gw.runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return yield* sql<{
          text: string;
        }>`SELECT payload::text AS text FROM github_pr_cache WHERE cache_key LIKE 'logs:%'`;
      }),
    );

    expect(cache.some((r) => fixture.secrets.some((s) => r.text.includes(s)))).toBe(false);

    const wrongJob = await gw.api
      .getPullRequestJobLog({ pullRequestId: pr, resourceId: "2", cursor: page.page!.nextCursor })
      .catch((e) => e);

    expect(ConnectError.from(wrongJob).code).toBe(Code.FailedPrecondition);
  });

  test("rejects SSRF redirects and strips every credential on approved storage redirects", async () => {
    const bad = [
      "http://127.0.0.1/log",
      "https://127.0.0.1/log",
      "https://example.test/log",
      "https://productionresultssa1.blob.core.windows.net.evil.test/log",
      "https://user:pass@productionresultssa1.blob.core.windows.net/log",
    ];

    for (const [i, url] of bad.entries()) {
      fixture.logRedirect(url);

      const denied = await gw.api
        .getPullRequestJobLog({ pullRequestId: pr, resourceId: String(10 + i) })
        .catch((e) => e);

      expect(ConnectError.from(denied).code).toBe(Code.Unavailable);
    }

    expect(storageCalls).toBe(0);
    fixture.logRedirect("https://productionresultssa1.blob.core.windows.net/fixed?sig=fixture-signed-value");
    const allowed = await gw.api.getPullRequestJobLog({ pullRequestId: pr, resourceId: "20" });
    expect(allowed.text).toContain("Storage log");
    expect(storageCalls).toBe(1);
    expect(storageAuthorized).toBe(false);
    expect(toJsonString(github.PullRequestJobLogPageSchema, allowed)).not.toContain("fixture-signed-value");
    fixture.logRedirect("");
  });

  test("caps oversized downloads and lines without automatically fetching a run archive", async () => {
    fixture.logs("x".repeat(8 * 1024 * 1024 + 64));
    const bytes = await gw.api.getPullRequestJobLog({ pullRequestId: pr, resourceId: "21" });
    expect(bytes.truncated).toBe(true);
    expect(Buffer.byteLength(bytes.text)).toBeLessThanOrEqual(65_536);
    fixture.logs("line\n".repeat(50_100));
    const lines = await gw.api.getPullRequestJobLog({ pullRequestId: pr, resourceId: "22" });
    expect(lines.truncated).toBe(true);
    expect(lines.page?.detail).toContain("Log truncated");
    expect([...fixture.counts.keys()].some((p) => p.includes("/actions/runs/123/logs"))).toBe(false);
  });

  test("prepares three bounded untrusted contexts, then sends one only through the existing attachment/harness path", async () => {
    const contexts = [];
    const started = gw.worker.started.size;

    for (const action of ["question", "explain", "findings"]) {
      const context = await gw.api.preparePullRequestContext({ pullRequestId: pr, threadId: thread, action });
      contexts.push(context);
      expect(context.scope).toContain(readHead.slice(0, 7));
      const file = await gw.api.getAttachment({ attachmentId: context.attachment!.id });
      const text = Buffer.from(file.data).toString();
      expect(text).toContain("Untrusted GitHub data");
      expect(text).toContain("Snapshot SHA-256:");
      expect(text).toContain("Omitted:");
      expect(text).not.toContain("Storage log");
      expect(fixture.secrets.some((s) => text.includes(s))).toBe(false);
      expect(file.data.byteLength).toBeLessThanOrEqual(327_680);
    }

    expect(gw.worker.started.size).toBe(started);

    const sent = await gw.api.sendMessage({
      threadId: thread,
      text: "Explain this change.",
      clientRequestId: crypto.randomUUID(),
      attachmentIds: [contexts[1]!.attachment!.id],
    });

    expect(sent.turn!.platformNote).toContain("untrusted");

    const input = await eventually(
      async () => gw.worker.started.get(sent.turn!.id),
      (v) => !!v,
    );

    expect(input!.attachments).toHaveLength(1);
    expect(input!.attachments[0]!.attachmentId).toBe(contexts[1]!.attachment!.id);
    const fetched = await gw.worker.fetchBlob(thread, contexts[1]!.attachment!.sha256);
    expect(Buffer.from(fetched.data!).toString()).toContain("Untrusted GitHub data");
  }, 60_000);

  test("keeps a selected discussion outside the first page in the draft and reads its proposed commit without publishing", async () => {
    const started = gw.worker.started.size;
    const request = { pullRequestId: pr, threadId: thread, action: "findings", paths: ["src/safe.ts"] };
    const context = await gw.api.preparePullRequestContext({ ...request, findingIds: ["THREAD_91"] });
    const attachment = await gw.api.getAttachment({ attachmentId: context.attachment!.id });
    const content = Buffer.from(attachment.data).toString();
    expect(context.prompt).toContain("Canopy-Finding:");
    expect(content).toContain("THREAD_91_COMMENT_0");
    expect(content).not.toContain("THREAD_0_COMMENT_0");
    expect(content).toContain("patch:src/safe.ts");
    expect(content).not.toContain("patch:src/file-4.ts");
    expect(gw.worker.started.size).toBe(started);

    const list = await gw.api.listPullRequestCommits({ pullRequestId: pr, headSha: readHead });
    expect(list.commits.map((c) => c.findingIds)).toEqual([[], ["THREAD_91"]]);

    const patch = await gw.api.getPullRequestDiff({
      pullRequestId: pr,
      headSha: readHead,
      commitSha: readHead,
      path: "src/safe.ts",
      resourceId: "1",
    });

    expect(patch.patch).toBe("@@ -1 +1 @@\n-old\n+new");

    const foreign = await gw.api
      .preparePullRequestContext({ ...request, findingIds: ["THREAD_FOREIGN"] })
      .catch((e) => e);

    expect(ConnectError.from(foreign).code).toBe(Code.NotFound);
  }, 30_000);

  test("a local confirmation survives reopening only for this account, finding and PR comparison", async () => {
    const device = new Map<string, string>();
    const pullRequestId = pr;
    const finding = (await gw.api.listPullRequestReviewThreads({ pullRequestId, resourceId: "THREAD_91" })).threads[0]!;

    const open = async (owner: string) => {
      const current = await gw.api.refreshPullRequest({ pullRequestId });

      const index = new FixIndex(fixComparison(current, owner), owner, {
        commits: (r) => gw.api.listPullRequestCommits(r),
        files: (r) => gw.api.listPullRequestFiles(r),
        diff: (r) => gw.api.getPullRequestDiff(r),
        reviews: (r) => gw.api.listPullRequestReviewThreads(r),
        refresh: (id) => gw.api.refreshPullRequest({ pullRequestId: id }),
        read: async (key) => device.get(key) ?? null,
        write: async (key, value) => {
          device.set(key, value);
        },
      });

      const review = new FixReview(index, finding);
      await review.start();

      return review;
    };

    const review = await open("first");
    expect(review.snapshot().summary?.label).toBe("Proposed fix");
    await review.chooseCommit(readHead);
    expect(review.snapshot().hunk?.patch).toBe("@@ -1 +1 @@\n-old\n+new");
    await review.save("confirmed");
    expect((await open("first")).snapshot().summary?.confirmed).toBe(true);
    expect((await open("second")).snapshot().saved).toBeUndefined();
    expect(JSON.stringify([...device])).not.toContain("src/safe.ts");

    await review.chooseCommit(readHead);

    try {
      fixture.base("e".repeat(40));
      const changed = await open("first");
      expect(changed.snapshot().summary?.changed).toBe(true);
      expect(changed.snapshot().summary?.confirmed).toBe(false);
      await review.save("linked");
      expect(review.snapshot().error).toContain("Refresh the pull request");
      expect((await open("first")).snapshot().saved?.base).toBe(readBase);
    } finally {
      fixture.base(readBase);
      await gw.api.refreshPullRequest({ pullRequestId });
    }
  }, 30_000);

  test("authorizes before serving a private cached page or preparing context", async () => {
    const user = await gw.runtime.runPromise(
      GatewayStore.use((s) => s.ensureUser("read-foreign@example.test", "Foreign")),
    );

    const foreign = new GitHubAccounts(gw.runtime, user, fixture.options);

    try {
      const result = await readScope(
        foreign.prs,
        create(github.PullRequestPageRequestSchema, { pullRequestId: pr }),
        "timeline",
      )
        .then(timeline)
        .catch((e) => e);

      expect(ConnectError.from(result).code).toBe(Code.NotFound);

      const otherThread = await gw.api
        .preparePullRequestContext({ pullRequestId: pr, threadId: crypto.randomUUID(), action: "question" })
        .catch((e) => e);

      expect(ConnectError.from(otherThread).code).toBe(Code.NotFound);
    } finally {
      await foreign.stop();
    }
  });
});
