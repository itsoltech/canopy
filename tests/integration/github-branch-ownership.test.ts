import { describe, expect, test } from "bun:test";
import { create, toJson } from "@bufbuild/protobuf";
import { timestampNow } from "@bufbuild/protobuf/wkt";
import { ItemStatus, Provider, ThreadEventSchema, ui } from "@canopy/contracts";
import { GatewayStore } from "@canopy/gateway/store";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { coreGitHubHost } from "../../apps/gateway/src/core/core-composition.ts";
import { GitHubDetection } from "../../apps/gateway/src/github/detection.ts";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { detectionPull, githubDetectionFixture } from "./support/github-detection.ts";
import { pollingFixture } from "./support/github-polling.ts";
import { connectGitHub } from "./support/github-pr.ts";

const repo = "itsoltech/canopy";
const gitRepository = "github.com/itsoltech/canopy";
const head = "a".repeat(40);
const branch = "feat/bid-multi-location";

async function idle(gw: ScriptedTestGateway, threadId: string) {
  const result = await eventually(
    () => gw.api.getThread({ threadId }),
    (r) => r.thread?.status === "idle",
  );

  expect(result.thread?.status).toBe("idle");

  return result.thread!;
}

async function createRepoProject(gw: ScriptedTestGateway, rootPath = "/repo/pinpoint") {
  const project = (await gw.api.createProject({ name: "PinPoint" })).project!;

  const workspace = (await gw.api.createWorkspace({ projectId: project.id, workerId: gw.workerId, rootPath }))
    .workspace!;

  await gw.runtime.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE project_workspaces SET git_origin=${gitRepository} WHERE id=${workspace.id}`;
    }),
  );

  return { project, workspace };
}

async function insertWorktree(
  gw: ScriptedTestGateway,
  projectId: string,
  workspaceId: string,
  path: string,
  options: { external?: boolean; branch?: string } = {},
) {
  return gw.runtime.runPromise(
    GatewayStore.use((s) =>
      s.insertWorktree({
        id: Bun.randomUUIDv7(),
        owner_user_id: gw.userId,
        project_id: projectId,
        workspace_id: workspaceId,
        worker_id: gw.workerId,
        repo_root: "/repo/pinpoint",
        path,
        branch: options.branch ?? branch,
        base_ref: "dev",
        base_commit: "",
        external: options.external ?? false,
      }),
    ),
  );
}

async function createCheckoutThread(gw: ScriptedTestGateway, projectId: string, workspaceId: string, title: string) {
  const created = (
    await gw.api.createThread({
      projectId,
      workspaceId,
      provider: Provider.CODEX,
      title,
      clientRequestId: Bun.randomUUIDv7(),
    })
  ).thread!;

  return idle(gw, created.id);
}

async function createWorktreeThread(
  gw: ScriptedTestGateway,
  projectId: string,
  workspaceId: string,
  worktreeId: string,
  title: string,
) {
  const created = (
    await gw.api.createThread({
      projectId,
      workspaceId,
      provider: Provider.CODEX,
      title,
      workspaceMode: ui.WorkspaceMode.EXISTING_WORKTREE,
      worktreeId,
      clientRequestId: Bun.randomUUIDv7(),
    })
  ).thread!;

  return idle(gw, created.id);
}

function mockGitPrContext(gw: ScriptedTestGateway, ref = branch, headOid = head) {
  gw.worker.handlers.set("readGitPrContext", (_value, reply) =>
    reply(true, {
      gitPrContext: {
        branch: ref,
        headOid,
        pushRemote: "origin",
        pushRef: ref,
        remotes: [{ name: "origin", fetchRepositories: [gitRepository], pushRepositories: [gitRepository] }],
      },
    }),
  );
}

async function drainDetection(gw: ScriptedTestGateway, rounds = 6) {
  for (let i = 0; i < rounds; i++) await gw.core.github.detection.tick();
}

describe("GitHub automatic PR branch ownership and watch gating", () => {
  test("shared workspace checkouts never auto-link from branch discovery, while tool output and link_pull_request stay scoped", async () => {
    const api = githubDetectionFixture();
    api.pulls.set(1140, detectionPull(1140, branch, head));

    const gw = await startScriptedSqliteTestGateway({
      github: api.options,
      worker: { hello: { capabilities: ["git_pr_context_v1", "git_heads"] } },
    });

    try {
      await gw.core.github.detection.stop();
      const accountId = await connectGitHub(gw, api);
      await gw.api.setGitHubRepositoryAccount({ repositoryName: repo, accountId });
      mockGitPrContext(gw);

      const { project, workspace } = await createRepoProject(gw);
      const changenotes = await createCheckoutThread(gw, project.id, workspace.id, "Change notes for version 5.0.0");
      const screenshot = await createCheckoutThread(gw, project.id, workspace.id, "Explain attached screenshot");
      const archived = await createCheckoutThread(gw, project.id, workspace.id, "Old archived thread");
      await gw.api.setThreadArchived({ threadId: archived.id, archived: true });

      // Branch switch in the shared checkout broadcasts only active threads and schedules no branch discovery.
      const changed = await gw.runtime.runPromise(
        GatewayStore.use((s) =>
          s.saveGitHead(gw.workerId, [changenotes.id, screenshot.id, archived.id], { branch, detachedCommit: "" }),
        ),
      );

      expect([...changed].sort()).toEqual([changenotes.id, screenshot.id].sort());
      await gw.core.github.accounts.run((s) => s.detectionSeed(gw.userId));
      await gw.core.github.accounts.run((s) => s.detectionRequest(gw.userId, changenotes.id, true));
      await gw.core.github.accounts.run((s) => s.detectionRequest(gw.userId, screenshot.id, false));

      const revisionBefore = (await gw.api.getThread({ threadId: changenotes.id })).thread!.pullRequestRevision;
      await gw.api.listThreadPullRequests({ threadId: changenotes.id });

      const detection = new GitHubDetection(gw.core.github.accounts, coreGitHubHost(gw.core));

      try {
        await detection.tick();
        await detection.tick();

        expect((await gw.api.listThreadPullRequests({ threadId: changenotes.id })).links).toEqual([]);
        expect((await gw.api.listThreadPullRequests({ threadId: screenshot.id })).links).toEqual([]);
        expect((await gw.api.getThread({ threadId: changenotes.id })).thread!.pullRequestRevision).toBe(revisionBefore);
        expect(api.requests).toEqual([]);

        // Tool output in `screenshot` links PR #1140 ONLY to `screenshot`, never to `changenotes`.
        const event = create(ThreadEventSchema, {
          threadId: screenshot.id,
          eventId: Bun.randomUUIDv7(),
          occurredAt: timestampNow(),
          body: {
            case: "itemCompleted",
            value: {
              item: {
                itemId: "gh-pr-create",
                status: ItemStatus.COMPLETED,
                content: {
                  case: "commandExecution",
                  value: {
                    command: "gh pr create",
                    exitCode: 0,
                    output: "https://github.com/itsoltech/canopy/pull/1140\n",
                  },
                },
              },
            },
          },
        });

        await gw.runtime.runPromise(
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            yield* sql`INSERT INTO thread_events(thread_id,seq,event_id,origin,kind,item_id,payload,occurred_at)
              SELECT ${screenshot.id},coalesce(max(seq),0)+1,${event.eventId},'worker','item_completed','gh-pr-create',${JSON.stringify(toJson(ThreadEventSchema, event))},strftime('%Y-%m-%dT%H:%M:%f000Z','now')
              FROM thread_events WHERE thread_id=${screenshot.id}`;
          }),
        );

        await detection.record(screenshot.id, false);
        await detection.tick();

        expect((await gw.api.listThreadPullRequests({ threadId: screenshot.id })).links).toMatchObject([
          { source: "auto", evidence: "tool_output", summary: { ref: { number: 1140 } } },
        ]);
        expect((await gw.api.listThreadPullRequests({ threadId: changenotes.id })).links).toEqual([]);

        // Explicit agent tool linking also works in a shared checkout and stays scoped to its caller.
        api.pulls.set(1141, detectionPull(1141, "feat/other", "b".repeat(40)));

        const tool = await gw.worker.callTool({
          threadId: changenotes.id,
          tool: "link_pull_request",
          args: { pull_request: "https://github.com/itsoltech/canopy/pull/1141" },
        });

        expect(tool.isError, tool.content).toBe(false);
        expect((await gw.api.listThreadPullRequests({ threadId: changenotes.id })).links).toMatchObject([
          { source: "auto", evidence: "agent_tool", summary: { ref: { number: 1141 } } },
        ]);
        expect((await gw.api.listThreadPullRequests({ threadId: screenshot.id })).links).toHaveLength(1);
      } finally {
        await detection.stop();
      }
    } finally {
      await gw.close();
      await api.close();
    }
  }, 30_000);

  test("branch discovery links only the unambiguous owner of a dedicated Canopy worktree and stops on shared or external worktrees", async () => {
    const api = githubDetectionFixture();
    api.pulls.set(42, detectionPull(42, branch, head));

    const gw = await startScriptedSqliteTestGateway({
      github: api.options,
      worker: { hello: { capabilities: ["git_pr_context_v1", "git_heads"] } },
    });

    try {
      const accountId = await connectGitHub(gw, api);
      await gw.api.setGitHubRepositoryAccount({ repositoryName: repo, accountId });
      mockGitPrContext(gw);

      const { project, workspace } = await createRepoProject(gw);
      const dedicated = await insertWorktree(gw, project.id, workspace.id, "/repo/wt-dedicated");
      const external = await insertWorktree(gw, project.id, workspace.id, "/repo/wt-external");

      const main = await createWorktreeThread(gw, project.id, workspace.id, dedicated.id, "Main worktree thread");

      const extThread = await createWorktreeThread(
        gw,
        project.id,
        workspace.id,
        external.id,
        "External worktree thread",
      );

      await gw.runtime.runPromise(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`UPDATE worktrees SET external=1 WHERE id=${external.id}`;
        }),
      );

      const spawn = await gw.worker.callTool({
        threadId: main.id,
        tool: "spawn_thread",
        args: { title: "Subagent", prompt: "Inspect branch", notify: false },
      });

      expect(spawn.isError, spawn.content).toBe(false);

      const sub = (await gw.api.listThreads({ projectId: project.id })).threads.find(
        (t) => t.parentThreadId === main.id && t.spawnedByAgent,
      )!;

      expect(sub.worktree?.id).toBe(dedicated.id);

      await gw.core.github.accounts.run((s) => s.detectionSeed(gw.userId));
      await gw.core.github.accounts.run((s) => s.detectionRequest(gw.userId, main.id, true));
      await gw.core.github.accounts.run((s) => s.detectionRequest(gw.userId, sub.id, false));
      await gw.core.github.accounts.run((s) => s.detectionRequest(gw.userId, extThread.id, false));
      await drainDetection(gw);

      // Dedicated worktree owner links #42; its subagent and the external worktree thread do not.
      expect((await gw.api.listThreadPullRequests({ threadId: main.id })).links).toMatchObject([
        { source: "auto", evidence: "branch", summary: { ref: { number: 42 } } },
      ]);
      expect((await gw.api.listThreadPullRequests({ threadId: sub.id })).links).toEqual([]);
      expect((await gw.api.listThreadPullRequests({ threadId: extThread.id })).links).toEqual([]);

      // Adding a second independent main thread to the same worktree makes ownership ambiguous.
      const secondMain = await createWorktreeThread(gw, project.id, workspace.id, dedicated.id, "Second main thread");
      const secondHead = "c".repeat(40);
      api.pulls.set(43, detectionPull(43, branch, secondHead));
      mockGitPrContext(gw, branch, secondHead);

      await gw.core.github.accounts.run((s) => s.detectionRequest(gw.userId, main.id, false));
      await gw.core.github.accounts.run((s) => s.detectionRequest(gw.userId, secondMain.id, false));
      await drainDetection(gw);

      expect(
        (await gw.api.listThreadPullRequests({ threadId: main.id })).links.map((l) => l.summary?.ref?.number),
      ).toEqual([42]);
      expect((await gw.api.listThreadPullRequests({ threadId: secondMain.id })).links).toEqual([]);

      // Archiving the competing main thread restores sole ownership to `main`.
      await gw.api.setThreadArchived({ threadId: secondMain.id, archived: true });
      await gw.core.github.accounts.run((s) => s.detectionRequest(gw.userId, main.id, true));
      await drainDetection(gw);

      expect(
        (await gw.api.listThreadPullRequests({ threadId: main.id })).links
          .map((l) => l.summary?.ref?.number)
          .sort((a, b) => (a ?? 0) - (b ?? 0)),
      ).toEqual([42, 43]);
    } finally {
      await gw.close();
      await api.close();
    }
  }, 30_000);

  test("an in-flight branch detection racing archival does not link the PR or leave error detail", async () => {
    const api = githubDetectionFixture();
    api.pulls.set(42, detectionPull(42, branch, head));

    const gw = await startScriptedSqliteTestGateway({
      github: api.options,
      worker: { hello: { capabilities: ["git_pr_context_v1", "git_heads"] } },
    });

    try {
      const accountId = await connectGitHub(gw, api);
      await gw.api.setGitHubRepositoryAccount({ repositoryName: repo, accountId });
      mockGitPrContext(gw);

      const { project, workspace } = await createRepoProject(gw);
      const dedicated = await insertWorktree(gw, project.id, workspace.id, "/repo/wt-archive-race");
      const thread = await createWorktreeThread(gw, project.id, workspace.id, dedicated.id, "Archive race");

      const release = Promise.withResolvers<void>();
      api.wait(release.promise);

      await gw.core.github.accounts.run((s) => s.detectionRequest(gw.userId, thread.id, true));
      const inFlight = gw.core.github.detection.tick();

      await eventually(
        async () => api.requests.length,
        (count) => count > 0,
      );

      await gw.api.setThreadArchived({ threadId: thread.id, archived: true });
      release.resolve();
      await inFlight;

      expect((await gw.api.listThreadPullRequests({ threadId: thread.id })).links).toEqual([]);

      const [job] = await gw.runtime.runPromise(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          return yield* sql<{ next_at: string; detail: string; lease_id: string | null }>`
            SELECT next_at, detail, lease_id FROM github_detection_jobs WHERE thread_id=${thread.id}`;
        }),
      );

      expect(job).toEqual({ next_at: "infinity", detail: "", lease_id: null });
    } finally {
      await gw.close();
      await api.close();
    }
  }, 30_000);

  test("existing ambiguous branch-only automatic watches end without waking the thread, keep links, and resume on confirmation", async () => {
    const fixture = pollingFixture();
    fixture.state.running = false;
    fixture.state.mergeable = "CONFLICTING";
    fixture.state.mergeStateStatus = "DIRTY";

    const gw = await startScriptedSqliteTestGateway({
      github: fixture.options,
      worker: { hello: { capabilities: ["git_pr_context_v1"] } },
    });

    try {
      await gw.core.github.detection.stop();
      const accountId = await connectGitHub(gw, fixture);
      await gw.api.setGitHubRepositoryAccount({ repositoryName: repo, accountId });

      const { project, workspace } = await createRepoProject(gw);
      const legacy = await createCheckoutThread(gw, project.id, workspace.id, "Legacy shared-checkout thread");

      // Load PR #42 so canonical github_pull_requests exists, then seed a pre-fix branch-only auto link,
      // an active automatic watch, and a waiting check note directly in SQLite.
      const snapshot = await gw.core.github.accounts.prs.load(repo, 42, true);
      const prId = snapshot.summary!.ref!.id;
      const watchId = Bun.randomUUIDv7();
      const noteId = Bun.randomUUIDv7();
      const sql = await gw.runtime.runPromise(SqlClient.SqlClient);

      await gw.runtime.runPromise(
        Effect.gen(function* () {
          yield* sql`INSERT INTO thread_pull_requests(owner_user_id,thread_id,pull_request_id,source,evidence,head_repository_id,head_ref,head_oid)
            VALUES(${gw.userId},${legacy.id},${prId},'auto','branch','777',${snapshot.headRef},${snapshot.summary!.headSha})`;
          yield* sql`INSERT INTO pr_check_watches(id,owner_user_id,thread_id,pull_request_id,notify_on,hops,head_sha)
            VALUES(${watchId},${gw.userId},${legacy.id},${prId},'["complete"]',1,${snapshot.summary!.headSha})`;
          yield* sql`INSERT INTO pr_check_notes(id,watch_id,thread_id,body,wake,hops)
            VALUES(${noteId},${watchId},${legacy.id},${JSON.stringify({
              watch_id: watchId,
              automatic: true,
              pull_request_id: prId,
              repository: repo,
              number: 42,
              url: "https://github.com/itsoltech/canopy/pull/42",
              head_sha: snapshot.summary!.headSha,
              head_changed: false,
              event: "ended",
              checks: [],
              omitted: 0,
              counts: { total: 0, passed: 0, failed: 0, skipped: 0, pending: 0 },
              reason: "conflict",
              watching: false,
              until: "",
            })},true,1)`;
        }),
      );

      // Delivery and watch tick both cancel the pending note and end the ambiguous automatic watch without waking the thread.
      await gw.core.github.checkWatches.deliver(legacy.id);
      fixture.advance(30_000);
      await gw.core.github.checkWatches.tick();

      const [note] = await gw.runtime.runPromise(
        sql<{ status: string }>`SELECT status FROM pr_check_notes WHERE id=${noteId}`,
      );

      const [watch] = await gw.runtime.runPromise(
        sql<{ status: string }>`SELECT status FROM pr_check_watches WHERE id=${watchId}`,
      );

      expect(note?.status).toBe("cancelled");
      expect(watch?.status).toBe("ended");
      expect(gw.worker.inputs.get(legacy.id)).toBeUndefined();

      // The existing link itself is preserved so the user loses no history.
      const beforeConfirm = await gw.api.listThreadPullRequests({ threadId: legacy.id });
      expect(beforeConfirm.links).toMatchObject([
        { source: "auto", evidence: "branch", summary: { ref: { number: 42 } } },
      ]);

      // Explicitly confirming/relinking the PR upgrades provenance and resumes automatic notifications.
      await gw.api.linkThreadPullRequest({
        threadId: legacy.id,
        url: "https://github.com/itsoltech/canopy/pull/42",
        expectedRevision: beforeConfirm.revision,
      });

      const afterConfirm = await gw.api.listThreadPullRequests({ threadId: legacy.id });
      expect(afterConfirm.links).toMatchObject([
        { source: "manual", evidence: "manual", summary: { ref: { number: 42 } } },
      ]);

      for (let round = 0; round < 16; round++) {
        fixture.advance(20_000);
        await gw.core.github.checkWatches.tick();

        if ((gw.worker.inputs.get(legacy.id)?.length ?? 0) > 0) break;
      }

      const delivered = await eventually(
        () =>
          gw.runtime.runPromise(
            sql<{ status: string }>`SELECT status FROM turns WHERE thread_id=${legacy.id} AND trigger='pr_checks'`,
          ),
        (rows) => rows.some((r) => r.status === "completed"),
      );

      expect(delivered).toHaveLength(1);
    } finally {
      await gw.close();
      await fixture.close();
    }
  }, 30_000);
});
