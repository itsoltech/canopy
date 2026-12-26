import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { CommandSchema } from "@canopy/contracts";
import { parseResearchTrials } from "@canopy/domain/autoresearch";
import { num, parseObject } from "@canopy/domain/json";
import { tempDirs, waitForProcessStopped } from "@canopy/testing";
import { attachedWorker } from "./link.test-support.ts";

const temp = tempDirs();
const runnerKey = "CANOPY_RESEARCH_RUNNER";
const previous = process.env[runnerKey];
const posix = test.skipIf(process.platform === "win32");
const relative = "plans/search.json";

afterEach(() => {
  if (previous === undefined) delete process.env[runnerKey];
  else process.env[runnerKey] = previous;
});

// A standalone CLI dependency exercises argv, process ownership and private disk state. It has no
// model or evaluator, and never executes input from the selected project.
const runnerProgram = String.raw`#!/usr/bin/env node
const fs = require("node:fs");
const { join } = require("node:path");
const [action, file, value] = process.argv.slice(2);
const read = name => JSON.parse(fs.readFileSync(name));
const write = (name, data) => {
  const tmp = name + "." + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, name);
};
fs.appendFileSync(join(__dirname,"calls"), action + "\n");
console.error("private console output");
if (Object.keys(process.env).some(k => k.startsWith("CANOPY_"))) process.exit(2);
if (action === "validate") process.exit(read(file).name === "invalid" ? 1 : 0);
const original = action === "run";
const config = read(original ? file : join(file, "config.resolved.json"));
const runId = "test-run";
const runDir = join(config.outputDir, runId);
const output = join(runDir, "state.json");
const control = join(runDir, "control.json");
const evaluation = n => ({
  ok:true, aggregatedMetrics:{loss:n}, totalDurationMs:99,
  attempts:[{metrics:{loss:n},stage:"full",seed:3,repetition:0,durationMs:90,metadata:"private metadata"}]
});
if (original) {
  fs.mkdirSync(runDir);
  if (config.project.sourceDir !== join(__dirname, "project") || config.agent.modelsPath !== join(__dirname,"project","plans","models.json")) process.exit(3);
  write(join(runDir, "config.resolved.json"), config);
  write(join(__dirname,"started"), {pid:process.pid,runDir});
}
if (action === "enqueue") {
  write(join(runDir,"ticket"), process.argv.slice(4));
  process.exit(0);
}
if (action === "pause" || action === "stop") {
  write(control, {...read(control),desiredState:action === "pause" ? "paused" : "stopped"});
  process.exit(0);
}
if (value !== "--no-ui" || (!original && action !== "resume")) process.exit(4);
if (!original && read(control).ownerPid) {
  write(control, {...read(control),desiredState:"running"});
  process.exit(0);
}
if (config.name === "starting") {
  setInterval(() => {}, 1000);
  return;
}
const done = config.name === "complete";
const state = original ? {
  runId, runDir, configPath:file, schemaVersion:6, status:done?"completed":"running",
  baseline:evaluation(100), acceptedMetrics:{loss:1}, researchGraph:{leaderId:"exp-1"},
  experiments: Array.from({length:done?65:1}, (_,i) => ({
    index:i+1, id:"exp-"+(i+1), parentId:i?"exp-1":"baseline", strategy:"explore",
    evaluation:evaluation(i+1), decision:{status:i?"pruned":"promote",reasons:["private reason"]},
    plan:{hypothesis:"Measure depth",expectedEffect:"Lower loss",searchSuggestion:{"params.json:depth":2}},
    conclusion:{summary:"Result "+config.evaluator.env.LOCAL_LOGIN},
    accounting:{agentUsage:{totalTokens:100,costUsd:0.25}},
  })),
} : {...read(output), status:"running"};
function persist(status) {
  state.status = status;
  write(output,state);
}
write(control,{ownerPid:process.pid, desiredState:"running"});
write(output,state);
if (done) process.exit(0);
process.on("SIGTERM", () => {
  write(control,{desiredState:"stopped"});
  persist("interrupted");
  process.exit(0);
});
setInterval(() => {
  const desired = read(control).desiredState;
  if (desired !== state.status) persist(desired);
  if (desired === "stopped") process.exit(0);
}, 10);
`;

function fixture(name = "complete") {
  const root = realpathSync(temp("canopy-scenario-"));
  const workspace = join(root, "project");
  mkdirSync(join(workspace, "plans"), { recursive: true });
  const data = temp("canopy-scenario-worker-");
  const runner = join(root, "runner.cjs");
  writeFileSync(runner, runnerProgram, { mode: 0o700 });
  process.env[runnerKey] = runner;
  const source = join(workspace, relative);

  const text = JSON.stringify({
    version: 2,
    name,
    project: { sourceDir: ".." },
    outputDir: "user-runs",
    agent: { modelsPath: "models.json" },
    evaluator: { env: { LOCAL_LOGIN: "private synthetic marker" } },
    metrics: { primary: { name: "loss", direction: "minimize" } },
    budget: { maxExperiments: 65 },
  });

  writeFileSync(source, text);
  const digest = createHash("sha256").update(text).digest("hex");
  const experimentId = crypto.randomUUID();
  const calls = join(root, "calls");

  function command(action: string, extra = {}) {
    const scenarioJson = JSON.stringify({
      action,
      path: relative,
      after: -1,
      digest: action === "validate" ? "" : digest,
      ...extra,
    });

    return create(CommandSchema, {
      commandId: crypto.randomUUID(),
      kind: { case: "evaluateResearch", value: { workspace, experimentId, timeoutSeconds: 15, scenarioJson } },
    });
  }

  const scope = crypto.randomUUID();

  function remove(location = workspace, hash = digest) {
    const transferJson = JSON.stringify({ verb: "removeScenario", scope, digest: hash, bytes: 0 });

    return create(CommandSchema, {
      commandId: crypto.randomUUID(),
      kind: {
        case: "evaluateResearch",
        value: { workspace: location, experimentId, timeoutSeconds: 10, transferJson },
      },
    });
  }

  return {
    remove,
    command,
    data,
    source,
    text,
    digest,
    workspace,
    root,
    calls,
    dir: join(data, "autoresearch", experimentId, "runs", "test-run"),
  };
}

type Worker = Awaited<ReturnType<typeof attachedWorker>>;

type Fixture = ReturnType<typeof fixture>;

async function result(host: Worker["host"], setup: Fixture, action: string, extra = {}) {
  const reply = await host.handleCommand(setup.command(action, extra));

  if (!reply?.ok) throw new Error(reply?.errorMessage ?? "The scenario command was not delivered.");
  const json = reply?.researchEvaluation?.scenarioJson ?? "";
  expect(json).not.toContain("private");
  expect(json).not.toContain(setup.root);
  const body = parseObject(json);

  return { body, trials: parseResearchTrials(JSON.stringify(body["trials"])) };
}

async function saved(setup: Fixture, status: string) {
  const path = join(setup.dir, "state.json");
  const deadline = performance.now() + 5000;

  while (performance.now() < deadline) {
    if (existsSync(path) && parseObject(readFileSync(path, "utf8"))["status"] === status) return;
    await Bun.sleep(10);
  }

  throw new Error("The scenario did not reach " + status);
}

posix(
  "the worker validates only an explicit local scenario, pins its bytes and withholds CLI diagnostics",
  async () => {
    const f = fixture();
    const worker = await attachedWorker(f.data);

    try {
      process.env[runnerKey] = "runner.cjs";
      expect(await worker.host.handleCommand(f.command("validate"))).toMatchObject({
        ok: false,
        errorMessage: expect.stringContaining("CANOPY_RESEARCH_RUNNER"),
      });
      process.env[runnerKey] = join(f.root, "runner.cjs");
      symlinkSync(join(f.workspace, "plans"), join(f.workspace, "link"));
      symlinkSync(f.source, join(f.workspace, "link.json"));

      for (const path of ["../plans/search.json", "link/search.json", "link.json", f.source]) {
        expect(await worker.host.handleCommand(f.command("validate", { path }))).toMatchObject({
          ok: false,
          errorCode: "AUTORESEARCH_SCENARIO",
        });
      }

      writeFileSync(f.source, f.text.replace('"version":2', '"version":1'));
      expect(await worker.host.handleCommand(f.command("validate"))).toMatchObject({
        ok: false,
        errorMessage: expect.stringContaining("version 2"),
      });
      expect(existsSync(f.calls)).toBe(false);
      writeFileSync(f.source, f.text);
      expect((await result(worker.host, f, "validate")).body).toMatchObject({
        digest: f.digest,
        metric: "loss",
        direction: "min",
        rounds: 65,
      });
      writeFileSync(f.source, f.text.replace("complete", "invalid"));
      expect(await worker.host.handleCommand(f.command("start"))).toMatchObject({
        ok: false,
        errorMessage: expect.stringContaining("changed"),
      });
      const reply = await worker.host.handleCommand(f.command("validate"));
      expect(reply?.errorMessage).toContain("could not validate");
      expect(reply?.errorMessage).not.toContain("private");
      expect(readFileSync(f.calls, "utf8")).toBe("validate\nvalidate\n");
    } finally {
      await worker.close();
    }
  },
);

posix("stopping an unacknowledged scenario prevents a delayed start from launching it", async () => {
  const f = fixture();
  const worker = await attachedWorker(f.data);

  try {
    expect((await result(worker.host, f, "stop")).body["status"]).toBe("stopped");
    expect(await worker.host.handleCommand(f.command("start"))).toMatchObject({
      ok: false,
      errorCode: "AUTORESEARCH_SCENARIO",
      errorMessage: expect.stringContaining("do not match"),
    });
    expect(existsSync(f.calls)).toBe(false);
  } finally {
    await worker.close();
  }
});

posix(
  "concurrent delivery and restart project the same bounded pages from one private run",
  async () => {
    const f = fixture();
    const first = await attachedWorker(f.data);

    try {
      await Promise.all([result(first.host, f, "start"), result(first.host, f, "start")]);
      await saved(f, "completed");
      const page = await result(first.host, f, "poll");
      expect(page.body).toMatchObject({ more: true, status: "completed", tokens: 6500, costUsd: 16.25 });
      expect(page.trials).toHaveLength(64);
      expect(page.trials[0]).toMatchObject({ index: 0, decision: "baseline", metrics: { loss: 100 } });
      expect(page.trials[1]).toMatchObject({
        index: 1,
        parentIndex: 0,
        decision: "improved",
        strategy: "explore",
        hypothesis: "Measure depth",
        prediction: "Lower loss",
        candidateJson: '{"params.json:depth":2}',
        samples: [{ stage: "full", repetition: 0, seed: 3, metrics: { loss: 1 }, durationMs: 90 }],
      });
      expect(readFileSync(f.source, "utf8")).toBe(f.text);
      expect(existsSync(join(f.workspace, "plans", "user-runs"))).toBe(false);
    } finally {
      await first.close();
    }

    const second = await attachedWorker(f.data);

    try {
      const page = await result(second.host, f, "start", { after: 63 });
      expect(page.body).toMatchObject({
        more: false,
        status: "completed",
        report: expect.stringContaining("experiment #1"),
      });
      expect(page.trials.map((t) => t.index)).toEqual([64, 65]);
      expect(page.trials[1]).toMatchObject({ parentIndex: 1, pruned: true, decision: "rejected" });
      expect((await result(second.host, f, "poll", { after: 65 })).trials).toEqual([]);
      expect(readFileSync(f.calls, "utf8")).toBe("validate\nrun\n");
      expect(await second.host.handleCommand(f.command("poll", { digest: "a".repeat(64) }))).toMatchObject({
        ok: false,
        errorMessage: expect.stringContaining("do not match"),
      });
      const state = join(f.dir, "state.json");
      renameSync(state, state + ".old");
      symlinkSync(state + ".old", state);
      expect(await second.host.handleCommand(f.command("poll"))).toMatchObject({
        ok: false,
        errorCode: "AUTORESEARCH_SCENARIO",
      });
    } finally {
      await second.close();
    }
  },
  15000,
);

posix(
  "pause and resume use the live CLI, disconnect interrupts it, and restart resumes its checkpoint",
  async () => {
    const f = fixture("live");
    const first = await attachedWorker(f.data);

    try {
      await result(first.host, f, "start");
      await saved(f, "running");
      await result(first.host, f, "pause");
      await saved(f, "paused");
      expect(await first.host.handleCommand(f.remove())).toMatchObject({
        ok: false,
        errorCode: "AUTORESEARCH_SCENARIO",
        errorMessage: expect.stringContaining("active"),
      });
      expect((await result(first.host, f, "poll")).body["status"]).toBe("paused");
      const hypothesis = 'Smaller bins "with spaces" $(false)';
      await result(first.host, f, "enqueue", { hypothesis });
      expect(readFileSync(join(f.dir, "ticket"), "utf8")).toBe(JSON.stringify([hypothesis]));
      await result(first.host, f, "resume");
      await saved(f, "running");
      first.host.detach(first.link);
      await saved(f, "interrupted");
      await waitForProcessStopped(num(parseObject(readFileSync(join(f.root, "started"), "utf8"))["pid"]));
    } finally {
      await first.close();
    }

    const second = await attachedWorker(f.data);

    try {
      expect((await result(second.host, f, "poll")).body["status"]).toBe("paused");
      await result(second.host, f, "resume", { after: 1 });
      await saved(f, "running");
      await result(second.host, f, "stop");
      expect(await second.host.handleCommand(f.command("resume"))).toMatchObject({
        ok: false,
        errorCode: "AUTORESEARCH_SCENARIO",
      });
      await saved(f, "stopped");
      expect((await result(second.host, f, "poll")).body["status"]).toBe("stopped");
      expect(readFileSync(f.calls, "utf8")).toBe("validate\nrun\npause\nenqueue\nresume\nresume\nstop\n");
    } finally {
      await second.close();
    }
  },
  15000,
);

posix(
  "stopping during a long baseline cannot cause a second start after redelivery",
  async () => {
    const f = fixture("starting");
    const worker = await attachedWorker(f.data);

    try {
      await result(worker.host, f, "start");
      const marker = join(f.root, "started");
      const deadline = performance.now() + 3000;

      while (!existsSync(marker) && performance.now() < deadline) await Bun.sleep(10);
      expect(existsSync(marker)).toBe(true);
      const pid = num(parseObject(readFileSync(marker, "utf8"))["pid"]);
      expect((await result(worker.host, f, "poll")).body).toMatchObject({ status: "running", trials: [] });
      expect((await result(worker.host, f, "stop")).body["status"]).toBe("stopped");
      await waitForProcessStopped(pid);
      expect((await result(worker.host, f, "start")).body["status"]).toBe("stopped");
      expect(readFileSync(f.calls, "utf8")).toBe("validate\nrun\n");
    } finally {
      await worker.close();
    }
  },
  12000,
);

posix(
  "only matching private scenario checkpoints can be removed, and delayed starts stay fenced",
  async () => {
    const f = fixture();
    const first = await attachedWorker(f.data);

    try {
      await result(first.host, f, "start");
      await saved(f, "completed");
      await waitForProcessStopped(num(parseObject(readFileSync(join(f.root, "started"), "utf8"))["pid"]));
    } finally {
      await first.close();
    }

    const worker = await attachedWorker(f.data);

    try {
      for (const command of [f.remove(f.root), f.remove(f.workspace, "0".repeat(64))])
        expect(await worker.host.handleCommand(command)).toMatchObject({
          ok: false,
          errorCode: "AUTORESEARCH_SCENARIO",
          errorMessage: expect.stringContaining("match"),
        });
      const control = join(f.dir, "control.json");
      const previous = readFileSync(control, "utf8");
      writeFileSync(control, JSON.stringify({ desiredState: "stopped", ownerPid: process.pid }));
      expect(await worker.host.handleCommand(f.remove())).toMatchObject({
        ok: false,
        errorCode: "AUTORESEARCH_SCENARIO",
        errorMessage: expect.stringContaining("active"),
      });
      writeFileSync(control, previous);
      expect(await worker.host.handleCommand(f.remove())).toMatchObject({ ok: true });
      expect(existsSync(join(f.dir, "../.."))).toBe(false);
      expect(readFileSync(f.source, "utf8")).toBe(f.text);
    } finally {
      await worker.close();
    }

    const restart = await attachedWorker(f.data);

    try {
      expect(await restart.host.handleCommand(f.remove())).toMatchObject({ ok: true });
      expect(await restart.host.handleCommand(f.command("start"))).toMatchObject({
        ok: false,
        errorCode: "AUTORESEARCH_SCENARIO",
        errorMessage: expect.stringContaining("deleted"),
      });
      expect(readFileSync(f.calls, "utf8")).toBe("validate\nrun\n");
    } finally {
      await restart.close();
    }
  },
  15000,
);
