import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { isMessage } from "@bufbuild/protobuf";
import { AgentTool, PermissionMode, Provider, ProviderProfileKind, ResearchEvaluationSchema } from "@canopy/contracts";
import { parseResearchList, parseResearchPlanReply, type ResearchConfig } from "@canopy/domain/autoresearch";
import { THREAD_WORKTREE_SWITCH_CAPABILITY } from "@canopy/domain/release/protocol";
import { tempDirs } from "@canopy/testing";
import { researchPlans, researchThreadMode, reviewedSelection } from "@canopy/ui/autoresearch-plans";
import { SqlClient } from "effect/sql";
import { ensureDevUser, gatewayRuntime } from "../../apps/gateway/src/runtime.ts";
import {
  advance,
  config,
  finish,
  measurements,
  request,
  resetResearchGateway,
  revision,
  run,
  scriptWorker,
  settingsFor,
  start,
  turn,
  worker,
} from "./support/autoresearch.ts";
import { eventually, failure, type ScriptedTestGateway } from "./support/gateway.ts";
import { startGatewayRpc } from "./support/gateway-rpc.ts";
import { openScriptedSqliteTestGateway, startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { SCRIPTED_MODELS } from "./support/scripted-worker.ts";

type Gateway = Pick<ScriptedTestGateway, "api">;

const tempDir = tempDirs();
const specialist = { provider: Provider.CLAUDE, profileId: "lab" };
const claim = "## Hypothesis\nBatching helps.\n## Analysis\nFewer requests reduce overhead.";

const available = {
  hello: { capabilities: [...worker.hello.capabilities, "autoresearch_v2"] },
  claude: true,
  models: [
    ...SCRIPTED_MODELS,
    {
      ...specialist,
      models: [
        { id: "reader", isDefault: true, efforts: ["medium"], defaultEffort: "medium" },
        { id: "editor", description: "For coding tasks", efforts: ["low"], defaultEffort: "low" },
      ],
    },
  ],
};

async function plan(gw: Gateway, runId: string, draft: ResearchConfig, message: string, threadId?: string) {
  const configJson = JSON.stringify({ config: draft, message, threadId });
  const { dataJson } = await gw.api.autoresearch({ action: "plan", runId, configJson });

  return parseResearchPlanReply(dataJson);
}

async function proposal(gw: Gateway, runId: string, threadId: string) {
  const configJson = JSON.stringify({ threadId });
  const { dataJson } = await gw.api.autoresearch({ action: "proposal", runId, configJson });

  return parseResearchPlanReply(dataJson);
}

async function scratch(gw: Gateway) {
  const project = (await gw.api.getOverview({})).projects.find((item) => item.kind === "scratch")!;

  return settingsFor(project.id, project.workspaces[0]!.id, "sources");
}

async function started(gw: ScriptedTestGateway, threadId: string, index: number) {
  const turnId = await eventually(async () => Array.from(gw.worker.started.keys())[index], Boolean);
  const command = gw.worker.commands.find((kind) => kind.case === "startTurn" && kind.value.turnId === turnId);

  if (!turnId || command?.case !== "startTurn") throw new Error("Missing planning turn");
  const spec = command.value.profiledThread?.thread ?? command.value.thread;
  expect(spec).toMatchObject({ threadId, permissionMode: PermissionMode.ASK, provider: Provider.CODEX });
  expect(command.value).toMatchObject({ permissionMode: PermissionMode.ASK, model: "gpt-5.5" });

  return {
    text: command.value.input!.text,
    cwd: spec!.cwd,
    finish: (reply: string) => finish(gw, threadId, turnId, reply),
  };
}

function experiment(gw: ScriptedTestGateway) {
  scriptWorker(gw);
  gw.worker.handlers.set("listGitRefs", (_, reply) => {
    reply(true, {
      gitRefs: {
        isRepo: true,
        repoRoot: "/repo/search",
        worktrees: [{ path: "/repo/search", headCommit: revision }],
      },
    });
  });

  return config(gw, "measure");
}

async function enableLab(gw: ScriptedTestGateway) {
  await gw.api.saveProviderInstance({
    harness: Provider.CLAUDE,
    id: "lab",
    label: "Research lab",
    kind: ProviderProfileKind.NATIVE,
    create: true,
    allWorkers: true,
  });

  const ready = await eventually(async () => {
    const status = (await gw.api.getOverview({})).workers.find((w) => w.id === gw.workerId);

    if (
      !status ||
      status.appliedVersion !== status.configVersion ||
      !status.providerInstances.some((p) => p.id === "lab" && p.available)
    )
      return false;
    const [catalog] = (await gw.api.listModels({ workerId: gw.workerId })).workers;

    return catalog?.configVersion === status.appliedVersion;
  }, Boolean);

  expect(ready).toBe(true);
}

async function secondaryTurn(
  gw: ScriptedTestGateway,
  id: string,
  ordinal: number,
  role: "reviewer" | "implementer",
  permissionMode: PermissionMode,
) {
  const reviewing = role === "reviewer";

  const state = await advance(
    gw,
    id,
    (s) => gw.worker.started.size >= ordinal && (reviewing ? s.phase === "review" : !!s.implementing),
  );

  const threadId = reviewing ? state.reviewThreadId : state.implementerThreadId!;
  expect(threadId).not.toBe(state.threadId);
  const turnId = Array.from(gw.worker.started.keys())[ordinal - 1]!;
  const command = gw.worker.commands.find((c) => c.case === "startTurn" && c.value.turnId === turnId);

  if (command?.case !== "startTurn") throw new Error("Missing secondary agent turn");
  const spec = command.value.profiledThread?.thread ?? command.value.thread;
  const model = reviewing ? "reader" : "editor";
  expect(spec).toMatchObject({
    threadId,
    provider: Provider.CLAUDE,
    providerProfileId: "lab",
    model,
    permissionMode,
  });
  expect(command.value).toMatchObject({
    model,
    effort: reviewing ? "medium" : "low",
    permissionMode,
  });

  return { threadId, finish: (reply: string) => finish(gw, threadId, turnId, reply) };
}

describe("autoresearch planner and sandbox defaults", () => {
  let gw: ScriptedTestGateway;

  beforeAll(async () => {
    gw = await startScriptedSqliteTestGateway({
      worker: { hello: { capabilities: ["worktrees", THREAD_WORKTREE_SWITCH_CAPABILITY, "agent_tools_v1"] } },
    });
  }, 30_000);
  afterEach(async () => {
    await resetResearchGateway(gw);
  });
  afterAll(async () => {
    await gw?.close();
  });

  test("a draft experiment uses one planning worktree without evaluator access and pins each reply to its own draft", async () => {
    const draft = {
      ...(await experiment(gw)),
      profileId: "",
      question: "",
      metric: "",
      evaluator: "",
      shareCache: false,
      rounds: 8,
      budgetUsd: 4,
      effort: "high",
      protectedPaths: ["tests"],
    };

    const first = crypto.randomUUID();
    const owner = "Find a batch size that speeds up search.";
    const { threadId } = await plan(gw, first, draft, owner);
    const initial = await started(gw, threadId, 0);
    expect(initial.cwd).toStartWith("/trees/");
    expect(initial.text).toContain(owner);
    expect(initial.text).toContain("## Settings");
    expect(initial.text).not.toContain(draft.projectId);
    expect((await proposal(gw, first, threadId)).status).toBe("running");
    await initial.finish("## Message\nWhich metric should I minimize?");
    const clarification = { status: "ready" as const, threadId, message: "Which metric should I minimize?" };
    expect(await proposal(gw, first, threadId)).toEqual(clarification);
    const second = crypto.randomUUID();
    const next = { ...draft, profileId: "native", budgetUsd: 3, validatedRevision: revision };
    const answer = "Median latency. Keep recall at 95 or higher.";
    const sent = await plan(gw, second, next, answer, threadId);
    expect(sent.threadId).toBe(threadId);
    expect(await plan(gw, second, next, answer, threadId)).toEqual(sent);
    const followup = await started(gw, threadId, 1);
    expect(followup.cwd).toBe(initial.cwd);
    expect(followup.text).toContain(answer);
    expect(followup.text).toContain("Budget in USD · 3");
    await followup.finish(
      [
        "## Message",
        "Compare batch sizes at a fixed load.",
        "## Question",
        "Can batching reduce median latency?",
        "## Instructions",
        "Measure identical queries after warmup.",
        "## Settings",
        "- strategy: explore",
        "- metric: latency",
        "- direction: min",
        "- guard: errors min 0.02",
        "- objective: throughput max",
        "- protect: data/holdout",
        "- sweep: batch = 8, 16, 32",
        "- stage: warmup 0.1",
        "- stage: screen 0.5 60",
        "- rounds: 6",
        "- target: 20",
      ].join("\n"),
    );

    const result = await proposal(gw, second, threadId);
    expect(result.status).toBe("ready");
    expect(result.message).toBe("Compare batch sizes at a fixed load.");
    expect(result.config).toEqual({
      ...draft,
      profileId: "native",
      budgetUsd: 3,
      question: "Can batching reduce median latency?",
      instructions: "Measure identical queries after warmup.",
      metric: "latency",
      strategy: "explore",
      guards: [{ metric: "errors", direction: "min", limit: 0.02 }],
      objectives: [{ metric: "throughput", direction: "max" }],
      protectedPaths: ["tests", "data/holdout"],
      sweep: { parameter: "batch", values: [8, 16, 32] },
      stages: [
        { name: "warmup", ratio: 0.1 },
        { name: "screen", ratio: 0.5, threshold: 60 },
      ],
      rounds: 6,
      target: 20,
    });
    expect(await proposal(gw, first, threadId)).toEqual(clarification);
    const other = await config(gw, "measure", "other");
    expect(await failure(plan(gw, crypto.randomUUID(), other, owner, threadId))).toContain("settings changed");
    expect(gw.worker.commands.filter((kind) => kind.case === "createWorktree")).toHaveLength(1);
    expect(parseResearchList((await gw.api.autoresearch({ action: "list" })).dataJson)).toEqual([]);
    expect(measurements(gw)).toHaveLength(0);
  }, 15_000);

  test("the planner keeps Markdown subheadings and accepts a shorter revision in the same thread", async () => {
    gw.worker.holdTurns = true;
    const draft = await scratch(gw);
    const first = crypto.randomUUID();
    const { threadId } = await plan(gw, first, draft, "Compare the available evidence.");
    const initial = await started(gw, threadId, 0);
    expect(initial.text).toContain("4000 characters");

    const instructions =
      "### Sources\nCompare independent studies.\n\n#### Limitations\nCheck for selection bias.".padEnd(4000, "x");

    const reply = (body: string) =>
      `## Message\nCompare the evidence.\n## Instructions\n${body}\n## Settings\n- strategy: explore`;

    await initial.finish(reply(instructions.padEnd(4450, "x")));
    const rejected = await proposal(gw, first, threadId);
    expect(rejected.status).toBe("failed");
    expect(rejected.config).toBeUndefined();
    expect(rejected.message).toMatch(/instructions.*4,450.*4,000/);

    if (!rejected.suggestedReply) throw new Error("Missing request to shorten the proposal");
    expect(rejected.suggestedReply).toMatch(/shorten the instructions/i);
    expect(gw.worker.started.size).toBe(1);

    const second = crypto.randomUUID();
    await plan(gw, second, draft, rejected.suggestedReply, threadId);
    const next = await started(gw, threadId, 1);
    await next.finish(reply(instructions));
    expect(await proposal(gw, second, threadId)).toEqual({
      threadId,
      status: "ready",
      message: "Compare the evidence.",
      config: { ...draft, instructions, strategy: "explore" },
    });
  }, 15_000);

  test("planner rejects untrusted settings and malformed replies without exposing them or weakening limits", async () => {
    const draft = {
      ...(await experiment(gw)),
      budgetUsd: 2,
      maxMinutes: 10,
      stopOnExhaustion: true,
      target: 20,
      minimumDelta: 0.1,
      shareCache: false,
      sweep: { parameter: "batch", values: [8, 16] },
    };

    let threadId: string | undefined;

    const invalid = [
      '## Message\nSuggested value {"private": 1}',
      '## Message\nCheck the evidence.\n## Question\n["private"]',
      "## Message\nCheck the evidence.\n## Unexpected\nprivate",
      "## Message\nCheck the evidence.\n## Message\nprivate",
      "## Message\nCheck the evidence.\n## Settings\n### private\n- rounds: 1",
      ...[
        "rounds: 0",
        "budgetUsd: 5",
        "maxMinutes: 30",
        "stopOnExhaustion: false",
        "scenarioPath: run.json",
        "shareCache: true",
        "model: gpt-6.1-sol",
        "evaluator: run.py",
        "target: 10",
        "minimumDelta: 0",
        "direction: max",
        "mutablePaths: src",
        "protect: ../data",
        "stage: first 0.4\n- stage: second 0.2",
        "sweep: depth = 1, 2",
      ].map((item) => "## Message\nApply private changes.\n## Question\nReplacement\n## Settings\n- " + item),
    ];

    for (const [index, response] of invalid.entries()) {
      const id = crypto.randomUUID();
      const sent = await plan(gw, id, draft, "Refine the question.", threadId);
      threadId = sent.threadId;
      const active = await started(gw, threadId, index);
      await active.finish(response);
      const reply = await proposal(gw, id, threadId);
      expect(reply.status).toBe("failed");
      expect(reply.config).toBeUndefined();
      expect(reply.message).not.toContain("private");
      expect(reply.suggestedReply).not.toContain("private");
    }

    expect(parseResearchList((await gw.api.autoresearch({ action: "list" })).dataJson)).toEqual([]);
  }, 15_000);

  test("planning a selected scenario provides advice without running it or replacing its settings", async () => {
    const project = await experiment(gw);

    const draft = {
      ...settingsFor(project.projectId, project.workspaceId, "sources"),
      mode: "measure" as const,
      scenarioPath: "scenarios/search.json",
      rounds: 0,
    };

    const id = crypto.randomUUID();
    const { threadId } = await plan(gw, id, draft, "How do I cap the cost?");
    const first = await started(gw, threadId, 0);
    expect(first.text).toContain(draft.scenarioPath);
    await first.finish("## Message\nSet the budget in the scenario file.");
    expect(await proposal(gw, id, threadId)).toEqual({
      threadId,
      status: "ready",
      message: "Set the budget in the scenario file.",
    });

    const next = crypto.randomUUID();
    await plan(gw, next, draft, "Set a limit of 4 rounds.", threadId);
    await (await started(gw, threadId, 1)).finish("## Message\nUse 4 rounds.\n## Settings\n- rounds: 4");
    const refused = await proposal(gw, next, threadId);
    expect(refused.status).toBe("failed");
    expect(refused.config).toBeUndefined();
    expect(measurements(gw)).toHaveLength(0);
  }, 15_000);

  test("a worker that cannot create the planning thread ends the pending proposal without passing through its error", async () => {
    gw.worker.handlers.set("createThread", (_, reply) => {
      reply(false, { errorCode: "CWD_NOT_FOUND", errorMessage: '{"private":"path"}' });
    });
    const id = crypto.randomUUID();
    const { threadId } = await plan(gw, id, await scratch(gw), "Help me choose sources.");

    const result = await eventually(
      () => proposal(gw, id, threadId),
      (reply) => reply.status !== "running",
    );

    expect(result.status).toBe("failed");
    expect(result.message).not.toContain("private");
    expect(result.suggestedReply).toBeUndefined();
    expect(result.config).toBeUndefined();
  }, 15_000);

  test("the planner can discuss worker costs and roles without enabling agents or allocating resources", async () => {
    const plans = researchPlans(request(gw));
    const pool = { poolId: "lab", count: 1, maxCostUsd: 2 };

    const draft = {
      ...(await experiment(gw)),
      fleet: {
        workspaceIds: [],
        parallelism: 2,
        dataPaths: ["data/raw.parquet"],
        outputPaths: ["model.bin"],
        pool: { ...pool, estimatedUsd: 1, revision: "approved" },
      },
    };

    let threadId: string | undefined;

    async function suggest(index: number, setting: string) {
      const id = crypto.randomUUID();
      const planned = await plans.plan(id, draft, "How should I divide up the work?", threadId);
      threadId = planned.threadId;
      const turnId = await eventually(async () => Array.from(gw.worker.started.keys())[index], Boolean);

      if (!turnId) throw new Error("Missing planning turn");
      const prompt = gw.worker.started.get(turnId)!.text;
      expect(prompt).toContain("data/raw.parquet");
      expect(prompt).toContain("model.bin");
      expect(prompt).toContain("USD 2");
      await finish(gw, threadId, turnId, "## Message\nConsider a coding model.\n## Settings\n- " + setting);

      return plans.proposal(id, threadId);
    }

    expect((await suggest(0, "autoAgents: true")).status).toBe("failed");
    expect((await suggest(1, "maxCostUsd: 20")).status).toBe("failed");
    expect((await suggest(2, "dataPaths: private.parquet")).status).toBe("failed");
    const safe = await suggest(3, "rounds: 1");
    expect(safe.config?.fleet).toEqual({ ...draft.fleet, pool });
    expect(safe.config?.autoAgents).toBeUndefined();
    expect(measurements(gw)).toHaveLength(0);
  }, 15_000);

  test("a project’s Sandbox choice lets the researcher take browser snapshots without a prompt and survives a defaults change", async () => {
    scriptWorker(gw);
    const { api, workerId } = gw;
    const tool = AgentTool.BROWSER;
    gw.worker.link.send({
      case: "agentToolsReport",
      value: { tools: [{ tool, installed: true, ready: true, version: "0.43.0" }] },
    });

    const ready = await eventually(
      async () => (await api.getOverview({})).workers.find((w) => w.id === workerId)?.agentTools[0]?.tool?.ready,
      Boolean,
    );

    expect(ready).toBe(true);
    await api.setAgentToolEnabled({ workerId, tool, enabled: true });

    try {
      const draft = await config(gw, "sources");
      const projectId = draft.projectId;
      await api.updateProjectSettings({ projectId, threadDefaults: { permissionMode: PermissionMode.FULL_AUTO } });
      const settings = await api.getSettings({});
      const project = settings.projects.find((item) => item.projectId === projectId)!;
      const mode = researchThreadMode(settings.user?.threadDefaults, project.threadDefaults, draft.provider, "linux");
      const plans = researchPlans(request(gw));
      const requested = { ...draft, permissionMode: mode };
      const { config: checked } = await plans.validate(requested);
      expect(checked.permissionMode).toBe(PermissionMode.FULL_AUTO);
      expect(reviewedSelection(requested, draft)).toBe(false);
      const { id } = await start(gw, checked);
      const expected = { permissionMode: PermissionMode.FULL_AUTO };
      const first = await turn(gw, id, 1, "research", expected);

      const result = await gw.worker.callTool({
        threadId: first.threadId,
        turnId: first.turnId,
        tool: "authorize_local_automation",
        args: {
          tool,
          name: "agent_browser_snapshot",
          arguments: JSON.stringify({ session: first.threadId, compact: true }),
        },
        expiresAt: new Date(Date.now() + 10_000),
      });

      expect(result.content).toBe("allowed");
      await api.updateProjectSettings({
        projectId,
        expectedVersion: project.version,
        threadDefaults: { permissionMode: PermissionMode.ASK },
      });
      await first.finish(claim + "\n## Sources\nNone");
      const review = await turn(gw, id, 2, "review", expected);
      await review.finish("## Verdict\nuncertain\n## Evidence\nNo primary source.\n## Sources\nNone");
      const report = await turn(gw, id, 3, "report", expected);
      await report.finish("More evidence is needed.");
      await advance(gw, id, (s) => s.status === "completed");
    } finally {
      await api.setAgentToolEnabled({ workerId, tool, enabled: false });
    }
  }, 15_000);
});

describe("autoresearch specialist agent assignments", () => {
  let gw: ScriptedTestGateway;

  beforeAll(async () => {
    gw = await startScriptedSqliteTestGateway({ worker: available });
    await enableLab(gw);
  }, 30_000);
  afterEach(async () => {
    await resetResearchGateway(gw);
  });
  afterAll(async () => {
    await gw?.close();
  });

  test("the assigned reviewer and repair use the selected provider instance and the researcher writes the report", async () => {
    scriptWorker(gw);
    const permissionMode = PermissionMode.FULL_ACCESS;

    const draft = {
      ...(await config(gw, "sources")),
      autoAgents: true,
      effort: "high",
      reviewerModel: "old-choice",
      permissionMode,
    } as const;

    const { config: checked } = await researchPlans(request(gw)).validate(draft);
    expect(checked.reviewerModel).toBeUndefined();
    expect(checked.assignments).toMatchObject([
      { role: "researcher", provider: Provider.CODEX, profileId: "native", model: "gpt-5.5", effort: "high" },
      { role: "reviewer", ...specialist, model: "reader", effort: "medium" },
    ]);
    expect(checked.assignments?.[1]?.reason).toContain("sources");
    const { id } = await start(gw, checked);
    const researcher = await turn(gw, id, 1, "research", { permissionMode });
    await researcher.finish(claim + "\n## Sources\n- https://example.org/study");
    const reviewer = await secondaryTurn(gw, id, 2, "reviewer", permissionMode);
    await reviewer.finish("Missing verdict.");
    const repair = await secondaryTurn(gw, id, 3, "reviewer", permissionMode);
    expect(repair.threadId).toBe(reviewer.threadId);
    await repair.finish("## Verdict\nsupported\n## Evidence\nFewer requests.\n## Sources\n- https://example.org/check");
    const report = await turn(gw, id, 4, "report", { permissionMode });
    expect(report.threadId).toBe(researcher.threadId);
    expect(gw.worker.turnSettings.get(report.turnId)?.effort).toBe("high");
    await report.finish("The replication supports batching.");
    const result = await advance(gw, id, (s) => s.status === "completed");
    expect(result.config.assignments).toEqual(checked.assignments);
    expect(result.trials[0]?.decision).toBe("supported");
  }, 15_000);

  test("automatic experiments assign the coding model to a separate implementer before measuring", async () => {
    scriptWorker(gw);
    gw.worker.handlers.set("evaluateResearch", (cmd, reply) => {
      if (!isMessage(cmd, ResearchEvaluationSchema)) return reply(false);
      const metricsJson = JSON.stringify({ latency: 21, recall: 97 });
      reply(true, { researchEvaluation: cmd.preflight ? { revision } : { revision, metricsJson } });
    });
    const draft = { ...(await config(gw, "measure")), autoAgents: true };
    const { config: checked } = await researchPlans(request(gw)).validate(draft);
    expect(checked.directed).toBe(true);
    expect(checked.assignments?.[1]).toMatchObject({
      role: "implementer",
      ...specialist,
      model: "editor",
      effort: "low",
    });
    const { validatedRevision: _revision, ...unverified } = checked;
    expect(await failure(start(gw, unverified))).toContain("Validate the experiment");
    expect(await failure(start(gw, { ...checked, directed: false }))).toContain("agent selection");
    const { id } = await start(gw, checked);
    await (await turn(gw, id, 1, "research")).finish(claim);
    const implementation = await secondaryTurn(gw, id, 2, "implementer", PermissionMode.ASK);
    expect(measurements(gw)).toHaveLength(2);
    await implementation.finish("## Parameters\n- batch: 8");
    await (await turn(gw, id, 3, "report")).finish("No measurable difference.");
    await advance(gw, id, (s) => s.status === "completed");
    expect(measurements(gw).at(-1)?.candidateJson).toEqual('{"batch":8}');
  }, 15_000);
});

describe("autoresearch assignment validation and revocation", () => {
  let gw: ScriptedTestGateway;

  beforeAll(async () => {
    gw = await startScriptedSqliteTestGateway({ worker });
  }, 30_000);
  afterEach(async () => {
    await gw.api.setInstanceModels({ harness: Provider.CODEX, id: "native", models: { hidden: [] } });
    await resetResearchGateway(gw);
  });
  afterAll(async () => {
    await gw?.close();
  });

  test("start rejects forged and stale assignments and dispatch never replaces a hidden reviewer", async () => {
    scriptWorker(gw);
    const plans = researchPlans(request(gw));
    const draft = { ...(await config(gw, "sources")), autoAgents: true };
    const { config: checked } = await plans.validate(draft);
    const researcher = checked.assignments![0]!;
    const reviewer = checked.assignments![1]!;
    expect(reviewer.model).toBe("gpt-6.1-sol");
    const forged = [researcher, { ...reviewer, model: "gpt-5.5" }];
    expect(await failure(start(gw, draft))).toContain("agent selection");
    expect(await failure(start(gw, { ...checked, autoAgents: false }))).toContain("agent selection");
    expect(await failure(start(gw, { ...checked, assignments: forged }))).toContain("agent selection");
    expect(await failure(start(gw, { ...checked, assignments: [researcher, researcher] }))).toContain(
      "agent selection",
    );
    expect(
      await failure(start(gw, { ...checked, assignments: [researcher, { ...reviewer, reason: "Approved" }] })),
    ).toContain("agent selection");
    expect((await plans.validate({ ...draft, assignments: forged })).config.assignments).toEqual(checked.assignments);
    const { id } = await start(gw, checked);
    const first = await turn(gw, id, 1, "research");
    await gw.api.setInstanceModels({ harness: Provider.CODEX, id: "native", models: { hidden: ["gpt-6.1-sol"] } });
    expect(await failure(start(gw, checked))).toContain("agent selection");
    const fallback = (await plans.validate(draft)).config.assignments;
    expect(fallback?.[1]).toMatchObject({ role: "reviewer", model: "gpt-5.5" });
    await first.finish(claim + "\n## Sources\nNone");
    const failed = await advance(gw, id, (s) => s.status === "failed");
    expect(failed.error).toContain("selected model is unavailable");
    expect((await run(gw, id)).reviewThreadId).toBe("");
    expect(gw.worker.started.size).toBe(1);
  }, 15_000);

  test("revoking a reviewer during worktree creation prevents the first review prompt", async () => {
    scriptWorker(gw);
    const draft = { ...(await config(gw, "sources")), autoAgents: true };
    const { config: checked } = await researchPlans(request(gw)).validate(draft);
    const { id } = await start(gw, checked);
    const first = await turn(gw, id, 1, "research");
    const prepare = gw.worker.handlers.get("createWorktree")!;
    gw.worker.handlers.set("createWorktree", async (...args) => {
      await gw.api.setInstanceModels({ harness: Provider.CODEX, id: "native", models: { hidden: ["gpt-6.1-sol"] } });
      await prepare(...args);
    });
    await first.finish(claim + "\n## Sources\nNone");
    const failed = await advance(gw, id, (s) => s.status === "failed");
    expect(failed.error).toContain("selected model is unavailable");

    // Delivery can lag behind failure. Check that the gateway never queued the prompt.
    const admitted = await gw.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) => sql`SELECT u.thread_id FROM turns u JOIN threads t ON t.id=u.thread_id
        WHERE t.workspace_id=${draft.workspaceId}`,
      ),
    );

    expect(admitted).toEqual([{ thread_id: first.threadId }]);
  }, 15_000);
});

test("planner requests cannot adopt ordinary threads, change agents or reuse a message key across owners", async () => {
  const file = join(tempDir("canopy-planner-"), "gateway.sqlite");
  const key = randomBytes(32);
  const gw = await openScriptedSqliteTestGateway(file, key, {});
  const id = crypto.randomUUID();
  const message = "Which evidence could settle this?";
  let threadId: string;
  let draft: ResearchConfig;

  try {
    gw.worker.holdTurns = true;
    draft = await scratch(gw);

    const { thread } = await gw.api.createThread({
      projectId: draft.projectId,
      workspaceId: draft.workspaceId,
      provider: draft.provider,
      model: draft.model,
      clientRequestId: id,
      permissionMode: PermissionMode.ASK,
    });

    expect(await failure(plan(gw, id, draft, message, thread!.id))).toContain("find this planning thread");
    const [first, retry] = await Promise.all([plan(gw, id, draft, message), plan(gw, id, draft, message)]);
    threadId = first.threadId;
    expect(retry).toEqual(first);
    expect(threadId).not.toBe(thread!.id);
    const active = await started(gw, threadId, 0);
    expect(active.cwd).toStartWith("/worker-data/scratch/");
    await active.finish("## Message\nCompare independent replications.");
    expect(await failure(proposal(gw, id, thread!.id))).toContain("find this planning thread");
    expect(await failure(plan(gw, id, draft, "A different request"))).toContain("different message");
    const changed = { ...draft, model: "gpt-6.1-sol" };
    expect(await failure(plan(gw, crypto.randomUUID(), changed, message, threadId))).toContain("settings changed");
    expect(gw.worker.started.size).toBe(1);
  } finally {
    await gw.close();
  }

  const reopened = await openScriptedSqliteTestGateway(file, key, { worker: { resumeJournal: true } }, gw);

  try {
    expect(await plan(reopened, id, draft, message)).toMatchObject({ threadId });
    expect((await proposal(reopened, id, threadId)).message).toBe("Compare independent replications.");
    await reopened.api.updateThread({ threadId, model: "gpt-6.1-sol" });
    expect(await failure(plan(reopened, crypto.randomUUID(), draft, message, threadId))).toContain("settings changed");
    await reopened.api.updateThread({ threadId, model: draft.model });
  } finally {
    await reopened.close();
  }

  const runtime = gatewayRuntime({ CANOPY_SQLITE_PATH: file, CANOPY_SECRETS_KEY: key.toString("base64") });

  try {
    const other = await ensureDevUser(runtime, "other@example.test");
    const rpc = await startGatewayRpc(runtime, other, key, { sqlitePath: file });

    try {
      expect(await failure(proposal(rpc, id, threadId))).toContain("find this planning thread");
    } finally {
      await rpc.close();
    }
  } finally {
    await runtime.dispose();
  }
}, 15_000);
