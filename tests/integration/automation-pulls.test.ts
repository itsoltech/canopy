import { expect, test } from "bun:test";
import { Provider } from "@canopy/contracts";
import type { Action, PullTrigger } from "@canopy/domain/automations";
import { createFlowPulls } from "../../apps/gateway/src/core/flow-pulls.ts";
import { startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { eventually } from "./support/gateway.ts";
import { connectGitHub } from "./support/github-pr.ts";
import {
  connectProjectPrMcp,
  projectPrFixture,
  projectPrMcp,
  projectPrRepository,
  prWorkspace,
} from "./support/github-project-prs.ts";

function graph(projectId: string, event: PullTrigger["event"], action: Action) {
  return JSON.stringify({
    version: 1,
    nodes: [
      { id: "watch", x: 0, y: 0, step: { kind: "pull", projectId, event } },
      { id: "act", x: 0, y: 150, step: action },
    ],
    links: [{ from: "watch", to: "act", port: "next" }],
  });
}

test("a new PR creates a thread and its later merge reaches the same thread once", async () => {
  const numbers = [1];
  let merged = false;

  const fixture = projectPrFixture(numbers, (n) => (merged && n === 2 ? "MERGED" : "OPEN"), {
    metadata: () => ({
      headRefName: "feature",
      reviewDecision: "REVIEW_REQUIRED",
      reviewRequests: {
        nodes: [{ requestedReviewer: { __typename: "User", login: "Alice" } }],
        pageInfo: { hasNextPage: false },
      },
    }),
  });

  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });

  try {
    await connectGitHub(gw, fixture);
    const workspace = await prWorkspace(gw, "/repo/automations");
    await eventually(
      () => gw.api.getOverview({}),
      (response) => response.workers.some((w) => w.providerInstances.some((i) => i.available)),
    );

    await gw.api.saveAutomation({
      enabled: true,
      name: "Open",
      graphJson: graph(workspace.projectId, "opened", {
        kind: "create",
        ...workspace,
        provider: Provider.CODEX,
        providerProfileId: "",
        model: "gpt-6.1-sol",
        title: "Review {{key}}",
        prompt: "{{repository}}{{key}} {{branch}} {{review}} {{reviewers}} {{checks}}",
        worktree: false,
      }),
    });

    const merge = await gw.api.saveAutomation({
      enabled: true,
      name: "Merge",
      graphJson: graph(workspace.projectId, "merged", {
        kind: "message",
        threadId: "$linked",
        prompt: "{{key}} {{state}}",
      }),
    });

    const tick = async (when: string) => {
      await gw.core.automations.tick(new Date(when));
      const { automations } = await gw.api.listAutomations({});

      return { open: automations.find((r) => r.name === "Open")!, merge: automations.find((r) => r.name === "Merge")! };
    };

    const baseline = await tick(merge.nextRunAt);
    expect(baseline.open.runs).toHaveLength(0);
    expect(baseline.merge.runs).toHaveLength(0);
    numbers.push(2);

    const { eventsJson } = await gw.api.listAutomationSamples({
      triggerJson: JSON.stringify({ kind: "pull", projectId: workspace.projectId, event: "opened" }),
    });

    expect(JSON.parse(eventsJson[0]!)).toMatchObject({
      key: "#2",
      repository: projectPrRepository,
      branch: "feature",
      review: "review_required",
      reviewers: "Alice",
      checks: "failure",
    });
    expect(eventsJson.join("")).not.toContain("sourceKey");
    // Sampling the new PR must not consume the change before the scheduled poll.
    const opened = await tick(baseline.merge.nextRunAt);
    expect(opened.open.runs).toHaveLength(1);
    expect(opened.open.runs[0]).toMatchObject({ status: "Completed" });
    const threadId = opened.open.runs[0]!.threadIds[0]!;
    await eventually(
      async () => gw.worker.inputs.get(threadId),
      (inputs) => !!inputs?.length,
    );
    expect(gw.worker.inputs.get(threadId)?.[0]).toEndWith(
      projectPrRepository + "#2 feature review_required Alice failure",
    );

    merged = true;
    const finished = await tick(opened.merge.nextRunAt);
    expect(finished.merge.runs[0]).toMatchObject({ status: "Completed", threadIds: [threadId] });
    await eventually(
      async () => gw.worker.inputs.get(threadId),
      (inputs) => inputs?.length === 2,
    );
    expect(gw.worker.inputs.get(threadId)?.[1]).toEndWith("#2 merged");
    const repeated = await tick(finished.merge.nextRunAt);
    expect(repeated.open.runs).toHaveLength(1);
    expect(repeated.merge.runs).toHaveLength(1);
  } finally {
    await gw.close();
    await fixture.close();
  }
}, 30000);

test("PR polling scopes the baseline to each source and rechecks overflow after an incomplete read", async () => {
  const numbers: number[] = [];
  const secondary = "itsoltech/secondary";
  const fixture = projectPrFixture(numbers, () => "OPEN", { repositories: [projectPrRepository, secondary] });
  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });
  const pulls = createFlowPulls(gw.core);

  try {
    await connectGitHub(gw, fixture);
    const { projectId } = await prWorkspace(gw, "/repo/primary");
    await prWorkspace(gw, "/repo/unrelated", "", "Unrelated", secondary);
    const since = new Date().toISOString();

    const poll = (cursor: string) =>
      pulls.poll({ kind: "pull", projectId, event: "checksFailed" }, cursor, since, new AbortController().signal);

    const baseline = await poll("");
    expect(baseline.events).toEqual([]);
    expect(fixture.browseRequests.flat().map((r) => r.name)).toEqual([projectPrRepository]);

    numbers.push(...Array.from({ length: 12 }, (_, i) => i + 1));
    await prWorkspace(gw, "/repo/also-watched", projectId, "", secondary);
    const batch = await poll(baseline.cursor);
    expect(batch.events.map((row) => row.repository + row.key)).toEqual(
      numbers.slice(0, 10).map((number) => projectPrRepository + "#" + number),
    );

    fixture.browseWith(() => Response.json({ errors: [{ type: "INTERNAL" }] }));
    const incomplete = await poll(batch.cursor);
    expect(incomplete.events).toEqual([]);
    expect(incomplete.cursor).toBe(batch.cursor);
    fixture.browseWith(() => undefined);

    numbers.push(13);
    const next = await poll(incomplete.cursor);
    expect(next.events.slice(0, 2).map((row) => row.key)).toEqual(["#11", "#12"]);
    expect(
      next.events
        .slice(2)
        .map((row) => row.sourceKey)
        .sort(),
    ).toEqual(['["777",13]', '["778",13]']);
    expect((await poll(next.cursor)).events).toEqual([]);
  } finally {
    await pulls.dispose();
    await gw.close();
    await fixture.close();
  }
}, 30000);

test("a full GitHub window distinguishes newly opened PRs from older ones returning after an update", async () => {
  const numbers = Array.from({ length: 61 }, (_, i) => i + 1);
  let broken = false;

  const fixture = projectPrFixture(numbers, () => "OPEN", {
    metadata: (n) => ({ createdAt: new Date(Date.UTC(2026, 11, 6, 0, n === 62 ? 1 : n)).toISOString() }),
    metadataErrors: (n) => (broken && n === 63 ? [["commits"]] : []),
  });

  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });
  const pulls = createFlowPulls(gw.core);

  try {
    await connectGitHub(gw, fixture);
    const { projectId } = await prWorkspace(gw, "/repo/window");
    const since = new Date().toISOString();

    const poll = (cursor: string) =>
      pulls.poll({ kind: "pull", projectId, event: "opened" }, cursor, since, new AbortController().signal);

    const baseline = await poll("");
    expect(baseline.status).toContain("60");
    expect(baseline.events).toEqual([]);

    numbers.push(62, 63);
    broken = true;
    const partial = await poll(baseline.cursor);
    expect(partial.events).toEqual([]);
    expect(partial.cursor).toBe(baseline.cursor);
    broken = false;
    const restored = await poll(partial.cursor);
    expect(restored.events.map((r) => r.key)).toEqual(["#63"]);
    numbers.splice(-2);
    expect((await poll(restored.cursor)).events).toEqual([]);
  } finally {
    await pulls.dispose();
    await gw.close();
    await fixture.close();
  }
}, 30000);

test("switching between overlapping GitHub sources does not reopen a pull request", async () => {
  const numbers = [1, 2, 3];
  const fixture = projectPrFixture(numbers);
  const mcp = projectPrMcp();
  const gw = await startScriptedSqliteTestGateway({ github: fixture.options });
  const pulls = createFlowPulls(gw.core);

  try {
    await connectGitHub(gw, fixture);
    const { projectId } = await prWorkspace(gw, "/repo/overlap");
    await connectProjectPrMcp(gw, mcp, projectId);
    const since = new Date().toISOString();

    const poll = (cursor: string) =>
      pulls.poll({ kind: "pull", projectId, event: "opened" }, cursor, since, new AbortController().signal);

    const initial = await poll("");
    expect(initial.events).toEqual([]);

    // MCP supplies #3 and #4 while native takes precedence for identical PRs.
    numbers.splice(2, 1, 4, 5);
    const changed = await poll(initial.cursor);
    expect(changed.events.map((row) => row.key)).toEqual(["#5"]);
    numbers.push(3);
    expect((await poll(changed.cursor)).events).toEqual([]);
  } finally {
    await pulls.dispose();
    await gw.close();
    await fixture.close();
    await mcp.close();
  }
}, 30000);
