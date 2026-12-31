import { expect } from "bun:test";
import { isMessage } from "@bufbuild/protobuf";
import { CreateWorktreeSchema, PermissionMode, Provider, ResearchEvaluationSchema, ui } from "@canopy/contracts";
import {
  maxResearchRounds,
  parseResearchDelta,
  parseResearchRun,
  type ResearchConfig,
  type ResearchRun,
} from "@canopy/domain/autoresearch";
import { num, parseObject } from "@canopy/domain/json";
import type { ResearchRequest } from "@canopy/ui/autoresearch-client";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { eventually, type ScriptedTestGateway } from "./gateway.ts";
import type { ScriptedWorker } from "./scripted-worker.ts";

export const worker = { hello: { capabilities: ["worktrees", "autoresearch_v1", "full_access"] } };
export const revision = "a".repeat(40);
export const cache = new Uint8Array([0, 255, 17]);

export async function config(
  gw: ScriptedTestGateway,
  mode: ResearchConfig["mode"],
  name = "search",
): Promise<ResearchConfig> {
  const projectId = (await gw.api.createProject({ name })).project!.id;
  const rootPath = "/repo/" + name;
  const { workspace } = await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath });
  await gw.api.updateWorktreeSettings({
    projectId,
    workerId: gw.workerId,
    settings: { location: "/trees", branchNaming: ui.BranchNaming.PREFIX },
  });

  return settingsFor(projectId, workspace!.id, mode);
}

export function settingsFor(projectId: string, workspaceId: string, mode: ResearchConfig["mode"]): ResearchConfig {
  return {
    projectId,
    workspaceId,
    mode,
    provider: Provider.CODEX,
    profileId: "native",
    model: "gpt-5.5",
    question: "Can batching reduce search latency without sacrificing recall?",
    rounds: 1,
    evaluator: mode === "measure" ? "bench/evaluate.py" : "",
    metric: mode === "measure" ? "latency" : "",
    direction: "min",
    guardMetric: mode === "measure" ? "recall" : "",
    guardDirection: "max",
    guardLimit: 95,
    seed: 39,
    timeoutSeconds: 12,
    shareCache: mode === "measure",
    cacheFromRunId: "",
  };
}

export function scriptWorker(gw: ScriptedTestGateway) {
  gw.worker.holdTurns = true;
  gw.worker.handlers.set("createWorktree", (request, reply, commandId) => {
    if (!commandId || !isMessage(request, CreateWorktreeSchema)) return reply(false);
    reply(true, {
      worktree: {
        path: "/trees/" + commandId,
        repoRoot: request.repoPath,
        branch: request.branch + "-" + commandId,
        baseRef: request.baseRef || "main",
        baseCommit: revision,
      },
    });
  });
}

export function evaluator(gw: ScriptedTestGateway, candidateRevision = revision) {
  const scores = new Map([
    [0, { latency: 100, recall: 98 }],
    [32, { latency: 25, recall: 90 }],
    [16, { latency: 60, recall: 95 }],
    [12, { latency: 70, recall: 96 }],
    [8, { latency: 80, recall: 98 }],
  ]);

  gw.worker.handlers.set("evaluateResearch", (request, reply) => {
    if (!isMessage(request, ResearchEvaluationSchema)) return reply(false);
    const metrics = scores.get(num(parseObject(request.candidateJson)["batch"]));

    if (!metrics) return reply(false, { errorMessage: "Unknown candidate" });
    reply(true, {
      researchEvaluation: {
        revision: request.candidateJson === "{}" ? revision : candidateRevision,
        metricsJson: JSON.stringify(metrics),
        cache,
        durationMs: 42,
        evidence: "Median of five samples",
      },
    });
  });
}

export function measurements(gw: ScriptedTestGateway) {
  return gw.worker.commands.flatMap((kind) => (kind.case === "evaluateResearch" ? [kind.value] : []));
}

export async function start(gw: ScriptedTestGateway, settings: ResearchConfig, runId: string = crypto.randomUUID()) {
  const { dataJson } = await gw.api.autoresearch({ action: "start", runId, configJson: JSON.stringify(settings) });

  return parseResearchRun(dataJson);
}

export async function run(gw: ScriptedTestGateway, runId: string, action: "get" | "pause" | "resume" | "stop" = "get") {
  return parseResearchRun((await gw.api.autoresearch({ action, runId })).dataJson);
}

export function request(gw: ScriptedTestGateway): ResearchRequest {
  return async (action, runId, configJson, signal) =>
    (await gw.api.autoresearch({ action, runId, configJson }, signal ? { signal } : {})).dataJson;
}

// While waiting for a turn only the header matters, even for runs with thousands of trials.
export async function header(gw: ScriptedTestGateway, runId: string) {
  const page = await request(gw)("sync", runId, JSON.stringify({ revision: -1, after: maxResearchRounds }));
  const { run } = parseResearchDelta(page);

  if (!run) throw new Error("Missing research run");

  return run;
}

export async function advance(
  gw: ScriptedTestGateway,
  runId: string,
  done: (state: ResearchRun) => boolean,
  read = run,
) {
  const state = await eventually(
    async () => {
      await gw.core.autoresearch.tick();

      return read(gw, runId);
    },
    (current) => current.status !== "running" || done(current),
  );

  if (!done(state)) throw new Error(`Unexpected research state ${state.status}/${state.phase} ${state.error}`);

  return state;
}

export async function finish(gw: ScriptedTestGateway, threadId: string, turnId: string, text: string) {
  const event = gw.worker.finish(threadId, turnId, text);
  const saved = await eventually(async () => (gw.worker.acks.get(threadId) ?? 0n) >= event.journalSeq, Boolean);
  expect(saved).toBe(true);
}

export async function turn(
  gw: ScriptedTestGateway,
  runId: string,
  ordinal: number,
  phase: "research" | "review" | "report",
  {
    expectedRoot = "/trees/",
    permissionMode = PermissionMode.ASK,
  }: {
    expectedRoot?: string;
    permissionMode?: PermissionMode;
  } = {},
) {
  const state = await advance(
    gw,
    runId,
    (current) => current.status === "running" && current.phase === phase && gw.worker.started.size >= ordinal,
    header,
  );

  const threadId = phase === "review" ? state.reviewThreadId : state.threadId;
  // The worker indexes actual turns by ID, even if a command arrives more than once.
  const turnId = Array.from(gw.worker.started.keys())[ordinal - 1]!;
  const command = gw.worker.commands.find((kind) => kind.case === "startTurn" && kind.value.turnId === turnId);

  if (command?.case !== "startTurn") throw new Error("Missing agent turn");
  const spec = command.value.profiledThread?.thread ?? command.value.thread;
  expect(spec).toMatchObject({ threadId, permissionMode, provider: Provider.CODEX });
  expect(spec?.cwd).toStartWith(expectedRoot);
  expect(command.value).toMatchObject({ permissionMode, model: "gpt-5.5" });

  return {
    threadId,
    turnId,
    cwd: spec!.cwd,
    prompt: command.value.input!.text,
    finish: (text: string) => finish(gw, threadId, turnId, text),
  };
}

export async function resetResearchGateway(gw: ScriptedTestGateway, extra: readonly ScriptedWorker[] = []) {
  await gw.core.autoresearch.stop();
  await gw.runtime.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DELETE FROM autoresearch_worktrees`;
      yield* sql`DELETE FROM autoresearch_deleted`;
      yield* sql`DELETE FROM autoresearch_cleanup`;
      yield* sql`DELETE FROM autoresearch_threads`;
      yield* sql`DELETE FROM autoresearch_templates`;
      yield* sql`DELETE FROM autoresearch_plans`;
      yield* sql`DELETE FROM autoresearch_sources`;
      yield* sql`DELETE FROM autoresearch_trials`;
      yield* sql`DELETE FROM autoresearch_runs`;
    }),
  );

  for (const w of [gw.worker, ...extra]) {
    w.commands.length = 0;
    w.handlers.clear();
    w.created.length = 0;
    w.inputs.clear();
    w.started.clear();
    w.attachments.clear();
    w.turnSettings.clear();
    w.turnServiceTiers.clear();
    w.turnModes.clear();
    w.steered.clear();
    w.holdTurns = false;
  }

  gw.core.autoresearch.start();
}

export function proposal(batch: number) {
  return [
    "## Hypothesis",
    `Batch ${batch} improves recall and latency.`,
    "## Analysis",
    "I predict latency 1 and recall 100.",
    "## Parameters",
    `- batch: ${batch}`,
  ].join("\n");
}
