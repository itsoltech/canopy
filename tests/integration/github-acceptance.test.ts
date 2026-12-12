import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { github } from "@canopy/contracts";
import { THREAD_VISUALS_CAPABILITY } from "@canopy/domain/release/protocol";
import { GatewayStore } from "@canopy/gateway/store";
import { Code } from "@connectrpc/connect";
import { eventually, type ScriptedTestGateway } from "./support/gateway.ts";
import { openScriptedSqliteTestGateway, startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { githubThread } from "./support/github-pr.ts";
import { prErrorCode } from "./support/github-project-prs.ts";
import { linkedRead, readFixture, readHead } from "./support/github-read.ts";
import { listArtifacts } from "./support/thread-artifacts.ts";

const State = github.AcceptanceState;

async function linked(gw: ScriptedTestGateway, fixture: ReturnType<typeof readFixture>) {
  const { thread, pr, account } = await linkedRead(gw, fixture);
  const { accessRevision } = await gw.api.getPullRequest({ pullRequestId: pr });

  return { threadId: thread, pullRequestId: pr, accountId: account, accessRevision, headSha: readHead };
}

test("a decision survives restart only for its linked PR, SHA and exact check", async () => {
  const dir = await mkdtemp(join(tmpdir(), "canopy-acceptance-"));
  const file = join(dir, "gateway.sqlite");
  const key = randomBytes(32);
  const fixture = readFixture();
  const options = { github: fixture.options };
  let gw = await openScriptedSqliteTestGateway(file, key, options);

  try {
    const target = await linked(gw, fixture);

    const save = {
      case: "save",
      value: { requirement: "Build the client", evidence: { case: "checkNodeId", value: "CHECK_131" } },
    } as const;

    const first = await gw.api.syncPullRequestAcceptance({ ...target, change: save });
    const item = first.current!.criteria[0]!;
    expect(item.state).toBe(State.CONFIRMED);
    expect(item.evidence).toMatchObject({ case: "check", value: { nodeId: "CHECK_131", output: "", runId: "123" } });
    expect(item.headSha).toBe(readHead);
    expect(await prErrorCode(gw.api.syncPullRequestAcceptance({ ...target, change: save }))).toBe(Code.Aborted);

    const accepted = await gw.api.syncPullRequestAcceptance({
      ...target,
      expectedRevision: first.current!.revision,
      change: { case: "accept", value: true },
    });

    expect(accepted.current?.decision.case).toBe("accepted");
    await gw.close();
    gw = await openScriptedSqliteTestGateway(file, key, options, gw);
    const read = () => gw.api.syncPullRequestAcceptance(target);
    expect((await read()).current).toEqual(accepted.current);

    const other = await githubThread(gw);
    expect(await prErrorCode(gw.api.syncPullRequestAcceptance({ ...target, threadId: other }))).toBe(Code.NotFound);
    expect(await prErrorCode(gw.api.syncPullRequestAcceptance({ ...target, accountId: crypto.randomUUID() }))).toBe(
      Code.FailedPrecondition,
    );

    const next = "c".repeat(40);
    fixture.head(next);
    expect(
      await prErrorCode(
        gw.api.syncPullRequestAcceptance({
          ...target,
          expectedRevision: accepted.current!.revision,
          change: { case: "accept", value: true },
        }),
      ),
    ).toBe(Code.FailedPrecondition);
    const updated = await gw.api.syncPullRequestAcceptance({ ...target, headSha: next });

    expect(updated.current?.decision.case).toBeUndefined();
    expect(updated.current?.criteria[0]).toMatchObject({ state: State.OUTDATED, headSha: readHead });
    expect(updated.history[0]).toEqual(accepted.current);
    expect(
      await prErrorCode(
        gw.api.syncPullRequestAcceptance({
          ...target,
          headSha: next,
          expectedRevision: updated.current!.revision,
          change: { case: "accept", value: true },
        }),
      ),
    ).toBe(Code.FailedPrecondition);

    fixture.head(readHead);
    const restored = await gw.api.syncPullRequestAcceptance({ ...target, refresh: true });
    expect(restored.current?.criteria[0]?.state).toBe(State.OUTDATED);
    const links = await gw.api.listThreadPullRequests({ threadId: target.threadId });
    await gw.api.unlinkThreadPullRequest({
      threadId: target.threadId,
      pullRequestId: target.pullRequestId,
      expectedRevision: links.revision,
    });
    expect(await prErrorCode(read())).toBe(Code.NotFound);
  } finally {
    await gw.close();
    await fixture.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 30_000);

async function publish(gw: ScriptedTestGateway, threadId: string, visualId?: string) {
  gw.worker.holdTurns = true;

  const idle = await eventually(
    () => gw.api.getThread({ threadId }),
    (r) => r.thread?.status === "idle",
  );

  expect(idle.thread?.status).toBe("idle");

  const { turn } = await gw.api.sendMessage({
    threadId,
    text: "Show the results",
    clientRequestId: crypto.randomUUID(),
  });

  const turnId = turn!.id;

  const running = await eventually(
    () => gw.runtime.runPromise(GatewayStore.use((s) => s.turnsOf(threadId))),
    (rows) => rows.some((row) => row.id === turnId && row.status === "running"),
  );

  expect(running.some((row) => row.id === turnId && row.status === "running")).toBe(true);

  const result = await gw.worker.callTool({
    threadId,
    turnId,
    tool: "render_visual",
    args: {
      title: "Results",
      description: "Recorded results",
      spec: { schema_version: 1, root: { type: "text", text: visualId ? "Second result" : "First result" } },
      ...(visualId && { visual_id: visualId, expected_version: 1 }),
    },
  });

  expect(result.isError).toBe(false);
  gw.worker.finish(threadId, turnId);

  const items = await eventually(
    () => listArtifacts(gw.api, threadId),
    (list) => list.some((i) => i.content.case === "visual" && i.content.value.version === (visualId ? 2 : 1)),
  );

  const item = items[0];

  if (item?.content.case !== "visual") throw new Error("Missing published visual");
  const visual = item.content.value;

  expect(visual.version).toBe(visualId ? 2 : 1);

  return { itemId: item.itemId, visualId: visual.visualId, version: visual.version };
}

test("only a visible publication in this thread can confirm a criterion, and a new version invalidates it", async () => {
  const fixture = readFixture();

  const gw = await startScriptedSqliteTestGateway({
    github: fixture.options,
    worker: { hello: { capabilities: [THREAD_VISUALS_CAPABILITY] } },
  });

  try {
    const target = await linked(gw, fixture);
    const artifact = await publish(gw, target.threadId);
    const other = await githubThread(gw);
    await gw.api.linkThreadPullRequest({ threadId: other, url: "https://github.com/itsoltech/canopy/pull/42" });

    const change = {
      case: "save",
      value: {
        requirement: "Compare the results",
        evidence: { case: "artifact", value: { ...artifact, title: "Forged" } },
      },
    } as const;

    expect(await prErrorCode(gw.api.syncPullRequestAcceptance({ ...target, threadId: other, change }))).toBe(
      Code.Aborted,
    );

    const saved = await gw.api.syncPullRequestAcceptance({ ...target, change });
    const item = saved.current!.criteria[0]!;
    expect(item.state).toBe(State.CONFIRMED);
    expect(item.evidence).toMatchObject({ case: "artifact", value: { ...artifact, title: "Results" } });

    await publish(gw, target.threadId, artifact.visualId);
    expect(
      await prErrorCode(
        gw.api.syncPullRequestAcceptance({
          ...target,
          expectedRevision: saved.current!.revision,
          change: { case: "accept", value: true },
        }),
      ),
    ).toBe(Code.Aborted);
    const updated = await gw.api.syncPullRequestAcceptance(target);
    expect(updated.current?.criteria[0]?.state).toBe(State.OUTDATED);
    expect(updated.history[0]?.criteria[0]).toEqual(item);

    const revised = await gw.api.syncPullRequestAcceptance({
      ...target,
      expectedRevision: updated.current!.revision,
      change: { case: "save", value: { id: item.id, requirement: "Verify totals" } },
    });

    expect(revised.current?.criteria[0]?.state).toBe(State.MISSING);

    const returned = await gw.api.syncPullRequestAcceptance({
      ...target,
      expectedRevision: revised.current!.revision,
      change: { case: "returnForChanges", value: { criterionIds: [item.id] } },
    });

    expect(returned.current?.decision).toMatchObject({ case: "returned", value: { criterionIds: [item.id] } });
    expect(await gw.runtime.runPromise(GatewayStore.use((s) => s.turnsOf(target.threadId)))).toHaveLength(2);
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("returning to an accepted commit while the card is closed requires new verification", async () => {
  const fixture = readFixture();
  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    const target = await linked(gw, fixture);

    const saved = await gw.api.syncPullRequestAcceptance({
      ...target,
      change: {
        case: "save",
        value: {
          requirement: "Build the release",
          evidence: { case: "checkNodeId", value: "CHECK_3" },
        },
      },
    });

    const accepted = await gw.api.syncPullRequestAcceptance({
      ...target,
      expectedRevision: saved.current!.revision,
      change: { case: "accept", value: true },
    });

    for (const sha of ["e".repeat(40), readHead]) {
      fixture.head(sha);
      const refreshed = await gw.api.getPullRequest({ pullRequestId: target.pullRequestId, refresh: true });
      expect(refreshed.summary?.headSha).toBe(sha);
    }

    const read = await gw.api.syncPullRequestAcceptance(target);
    expect(read.current?.criteria[0]?.state).toBe(State.OUTDATED);
    expect(read.current?.decision.case).toBeUndefined();
    expect(read.history[0]).toEqual(accepted.current);
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);

test("a check rerun cannot reuse the previous verdict or a result from a partial response", async () => {
  let id = "build";
  let conclusion = "SUCCESS";
  let partial = false;

  const fixture = readFixture((query) => {
    if (!query.includes("CanopyChecks")) return;

    const run = {
      __typename: "CheckRun",
      id,
      name: "Build",
      status: conclusion ? "COMPLETED" : "IN_PROGRESS",
      conclusion: conclusion || null,
    };

    const contexts = { nodes: [run], pageInfo: { endCursor: null, hasNextPage: false } };
    const commit = { oid: readHead, statusCheckRollup: { contexts } };
    const pullRequest = { id: "PR_fixture_42", headRefOid: readHead, commits: { nodes: [{ commit }] } };

    return Response.json({ data: { repository: { pullRequest } }, ...(partial && { errors: [{ type: "INTERNAL" }] }) });
  });

  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    const target = await linked(gw, fixture);

    const saved = await gw.api.syncPullRequestAcceptance({
      ...target,
      change: {
        case: "save",
        value: {
          requirement: "Build the release",
          evidence: { case: "checkNodeId", value: id },
        },
      },
    });

    const accepted = await gw.api.syncPullRequestAcceptance({
      ...target,
      expectedRevision: saved.current!.revision,
      change: { case: "accept", value: true },
    });

    const fresh = () => gw.api.syncPullRequestAcceptance({ ...target, refresh: true });

    conclusion = "";
    expect(
      await prErrorCode(
        gw.api.syncPullRequestAcceptance({
          ...target,
          expectedRevision: accepted.current!.revision,
          change: { case: "accept", value: true },
        }),
      ),
    ).toBe(Code.Aborted);
    const running = await fresh();
    expect(running.current?.decision.case).toBeUndefined();
    expect(running.current?.criteria[0]?.state).toBe(State.IN_PROGRESS);
    expect(running.history[0]).toEqual(accepted.current);
    conclusion = "FAILURE";
    expect((await fresh()).current?.criteria[0]?.state).toBe(State.FAILED);
    conclusion = "SUCCESS";
    partial = true;
    const incomplete = await fresh();
    expect(incomplete.checksIncomplete).toBe(true);
    expect(incomplete.current?.criteria[0]?.state).toBe(State.MISSING);
    partial = false;
    expect((await fresh()).current?.criteria[0]?.state).toBe(State.CONFIRMED);
    id = "different-build";
    const replaced = await fresh();
    expect(replaced.current?.criteria[0]?.state).toBe(State.OUTDATED);
    expect(replaced.current?.decision.case).toBeUndefined();
    expect(replaced.history.map((r) => r.revision)).toEqual([6n, 5n, 4n, 3n, 2n]);
    const earlier = await gw.api.syncPullRequestAcceptance({ ...target, beforeRevision: replaced.nextBeforeRevision });
    expect(earlier.history).toEqual([saved.current!]);
    expect(earlier.nextBeforeRevision).toBe(0n);
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30_000);
