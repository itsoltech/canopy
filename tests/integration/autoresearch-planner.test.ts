import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { PermissionMode, Provider } from "@canopy/contracts";
import { parseResearchList, parseResearchPlanReply, type ResearchConfig } from "@canopy/domain/autoresearch";
import { THREAD_WORKTREE_SWITCH_CAPABILITY } from "@canopy/domain/release/protocol";
import { tempDirs } from "@canopy/testing";
import { ensureDevUser, gatewayRuntime } from "../../apps/gateway/src/runtime.ts";
import { config, finish, measurements, revision, scriptWorker, settingsFor } from "./support/autoresearch.ts";
import { eventually, failure, type ScriptedTestGateway } from "./support/gateway.ts";
import { startGatewayRpc } from "./support/gateway-rpc.ts";
import { openScriptedSqliteTestGateway, startScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";

type Gateway = Pick<ScriptedTestGateway, "api">;

const tempDir = tempDirs();

async function plan(gw: Gateway, runId: string, config: ResearchConfig, message: string, threadId?: string) {
  const configJson = JSON.stringify({ config, message, threadId });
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

const worker = { hello: { capabilities: ["worktrees", THREAD_WORKTREE_SWITCH_CAPABILITY] } };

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

test("a draft experiment uses one planning worktree without evaluator access and pins each reply to its own draft", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker });

  try {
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
  } finally {
    await gw.close();
  }
}, 15000);

test("the planner keeps Markdown subheadings and accepts a shorter revision in the same thread", async () => {
  const gw = await startScriptedSqliteTestGateway();

  try {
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
    const revision = await started(gw, threadId, 1);
    await revision.finish(reply(instructions));
    expect(await proposal(gw, second, threadId)).toEqual({
      threadId,
      status: "ready",
      message: "Compare the evidence.",
      config: { ...draft, instructions, strategy: "explore" },
    });
  } finally {
    await gw.close();
  }
}, 15000);

test("planner rejects untrusted settings and malformed replies without exposing them or weakening limits", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker });

  try {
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
      const turn = await started(gw, threadId, index);
      await turn.finish(response);
      const reply = await proposal(gw, id, threadId);
      expect(reply.status).toBe("failed");
      expect(reply.config).toBeUndefined();
      expect(reply.message).not.toContain("private");
      expect(reply.suggestedReply).not.toContain("private");
    }

    expect(parseResearchList((await gw.api.autoresearch({ action: "list" })).dataJson)).toEqual([]);
  } finally {
    await gw.close();
  }
}, 15000);

test("planning a selected scenario provides advice without running it or replacing its settings", async () => {
  const gw = await startScriptedSqliteTestGateway({ worker });

  try {
    const project = await experiment(gw);

    const draft = {
      ...settingsFor(project.projectId, project.workspaceId, "sources"),
      mode: "measure" as const,
      scenarioPath: "scenarios/search.json",
      rounds: 0,
    };

    const id = crypto.randomUUID();
    const { threadId } = await plan(gw, id, draft, "How do I cap the cost?");
    const turn = await started(gw, threadId, 0);
    expect(turn.text).toContain(draft.scenarioPath);
    await turn.finish("## Message\nSet the budget in the scenario file.");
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
  } finally {
    await gw.close();
  }
}, 15000);

test("a worker that cannot create the planning thread ends the pending proposal without passing through its error", async () => {
  const gw = await startScriptedSqliteTestGateway();

  try {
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
  } finally {
    await gw.close();
  }
}, 15000);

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
    const turn = await started(gw, threadId, 0);
    expect(turn.cwd).toStartWith("/worker-data/scratch/");
    await turn.finish("## Message\nCompare independent replications.");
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
}, 15000);
