import { expect, test } from "bun:test";
import { existsSync, linkSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { CommandSchema, ResearchEvaluationSchema } from "@canopy/contracts";
import { researchAssets, researchTransferResult, type ResearchTransfer } from "@canopy/domain/autoresearch";
import { num, parseObject } from "@canopy/domain/json";
import { tempDirs, waitForProcessStopped } from "@canopy/testing";
import { Schema } from "effect";
import { workerCapabilities } from "../capabilities.ts";
import { Journal } from "../journal/index.ts";
import { attachedWorker } from "./link.test-support.ts";

const temp = tempDirs();
const experimentId = crypto.randomUUID();
const scope = crypto.randomUUID();
const parseAssets = Schema.decodeSync(Schema.fromJsonString(researchAssets));
const parseResult = Schema.decodeSync(Schema.fromJsonString(researchTransferResult));
const content = (bytes: Uint8Array) => ({ bytes: bytes.length, digest: Bun.SHA256.hash(bytes, "hex") });

function transfer(
  workspace: string,
  operation: Omit<ResearchTransfer, "scope"> & { scope?: string },
  chunk: Uint8Array = new Uint8Array(),
) {
  return create(CommandSchema, {
    commandId: crypto.randomUUID(),
    kind: {
      case: "evaluateResearch",
      value: {
        workspace,
        experimentId,
        timeoutSeconds: 30,
        transferJson: JSON.stringify({ scope, ...operation }),
        transferChunk: chunk,
      },
    },
  });
}

function evaluation(workspace: string, value: MessageInitShape<typeof ResearchEvaluationSchema> = {}) {
  return create(CommandSchema, {
    commandId: crypto.randomUUID(),
    kind: {
      case: "evaluateResearch",
      value: {
        workspace,
        experimentId,
        evaluator: "test/score.js",
        candidateJson: "{}",
        timeoutSeconds: 30,
        seed: 97,
        ...value,
      },
    },
  });
}

function repository(evaluator: string) {
  const workspace = realpathSync(temp("canopy-research-checkout-"));
  const script = join(workspace, "test", "score.js");
  mkdirSync(join(workspace, "test"));
  writeFileSync(script, evaluator);

  const git = (...args: string[]) => {
    const run = Bun.spawnSync(["git", "-c", "user.name=Tester", "-c", "user.email=test@example.com", ...args], {
      cwd: workspace,
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
      },
    });

    if (run.exitCode !== 0) throw new Error("Could not prepare Git fixture");

    return run.stdout.toString().trim();
  };

  git("init");
  git("add", "test");

  return { workspace, script, git };
}

test("WorkerHost evaluates committed blobs, pins the baseline across HEAD and replace refs and keeps cache off the journal", async () => {
  const { workspace, script, git } = repository(`
    const fs = require("node:fs");
    const e = process.env;
    const candidate = JSON.parse(fs.readFileSync(e.AUTORESEARCH_CANDIDATE_PATH));
    const data = fs.readFileSync("data.bin");
    if (fs.existsSync(".git") || fs.existsSync("untracked") || data.length !== 131072 || data.at(-1) !== 255 ||
        e.AUTORESEARCH_STAGE !== "full" || e.AUTORESEARCH_BUDGET_RATIO !== "1" || e.AUTORESEARCH_REPETITION !== "0" ||
        e.AUTORESEARCH_EXPERIMENT_ID !== "${experimentId}" || e.HOME !== e.TMPDIR || e.CANOPY_RESEARCH_TEST_MARKER)
      process.exit(1);
    fs.writeFileSync(e.AUTORESEARCH_ARTIFACT_DIR + "/report", "temporary");
    fs.writeFileSync("data.bin", "temporary");
    if (candidate.cache !== Boolean(e.AUTORESEARCH_CACHE_PATH) && candidate.cache !== undefined) process.exit(1);
    const cache = e.AUTORESEARCH_CACHE_PATH;
    if (cache) fs.appendFileSync(cache, Buffer.from([255, 0]));
    fs.writeFileSync(e.AUTORESEARCH_METRICS_PATH, JSON.stringify({
      metrics: { "score.avg": Number(e.AUTORESEARCH_SEED) + (candidate.n ?? 0) },
      evidence: candidate.label || (cache ? "shared" : "private")
    }));
  `);

  const data = Buffer.alloc(131072, 255);
  const binary = join(workspace, "data.bin");
  writeFileSync(binary, data);
  writeFileSync(join(workspace, ".gitattributes"), "data.bin export-ignore\n");
  git("add", ".");
  git("commit", "-m", "baseline");
  const revision = git("rev-parse", "HEAD");
  writeFileSync(script, "process.exit(1)");
  writeFileSync(join(workspace, "untracked"), "private");
  const f = await attachedWorker(temp("canopy-research-worker-"));
  const previous = process.env["CANOPY_RESEARCH_TEST_MARKER"];
  process.env["CANOPY_RESEARCH_TEST_MARKER"] = "private";

  try {
    const first = evaluation(workspace);
    const baseline = await f.host.handleCommand(first);
    expect(baseline).toMatchObject({
      ok: true,
      researchEvaluation: { revision, metricsJson: '{"score.avg":97}', evidence: "private" },
    });
    expect(await f.runtime.runPromise(Journal.use((j) => j.commandResult(first.commandId)))).toBeUndefined();
    git("commit", "-am", "changed evaluator");
    git("replace", revision, "HEAD");

    const candidate = evaluation(workspace, {
      revision,
      candidateJson: JSON.stringify({ n: 3, label: "data $(false)", cache: true }),
      shareCache: true,
      cache: new Uint8Array([0, 128]),
    });

    await f.runtime.runPromise(Journal.use((j) => j.rememberCommand({ commandId: candidate.commandId, ok: false })));
    const measurement = await f.host.handleCommand(candidate);
    expect(measurement).toMatchObject({
      ok: true,
      researchEvaluation: { revision, metricsJson: '{"score.avg":100}', evidence: "data $(false)" },
    });
    expect(Array.from(measurement?.researchEvaluation?.cache ?? [])).toEqual([0, 128, 255, 0]);
    expect(await f.runtime.runPromise(Journal.use((j) => j.commandResult(candidate.commandId)))).toMatchObject({
      ok: false,
    });
    expect(readFileSync(binary)).toEqual(data);
  } finally {
    if (previous === undefined) delete process.env["CANOPY_RESEARCH_TEST_MARKER"];
    else process.env["CANOPY_RESEARCH_TEST_MARKER"] = previous;
    await f.close();
  }
});

test("WorkerHost rejects unsafe paths, untracked evaluators, malformed output and attempts to return linked files", async () => {
  const { workspace, git } = repository(`
    const fs = require("node:fs");
    const env = process.env;
    const output = env.AUTORESEARCH_METRICS_PATH;
    const action = JSON.parse(fs.readFileSync(env.AUTORESEARCH_CANDIDATE_PATH)).action;
    const target = "private.json";
    fs.writeFileSync(target, '{"metrics":{"score":1},"evidence":"private data"}');
    if (action === "link") fs.linkSync(target, output);
    if (action === "symlink") fs.symlinkSync(process.cwd()+"/"+target,output);
    if (action === "invalid") fs.writeFileSync(output, '{"metrics":{"score":1e999}}');
    if (action === "large") fs.writeFileSync(output, '{"metrics":{"score":1}}'.padEnd(65537));
    if (action === "evidence") fs.writeFileSync(output, JSON.stringify({ metrics: { score: 1 }, evidence: "é".repeat(4097) }));
    if (action === "cache" || action === "cacheSize") {
      fs.copyFileSync(target, output);
      if (action === "cache") fs.linkSync(target, env.AUTORESEARCH_CACHE_PATH);
      else fs.writeFileSync(env.AUTORESEARCH_CACHE_PATH, Buffer.alloc(262145));
    }
    if (action === "error") {
      console.error("private data");
      process.exit(1);
    }
  `);

  git("commit", "-m", "fixture");
  const revision = git("rev-parse", "HEAD");
  writeFileSync(join(workspace, "untracked.js"), "process.exit(1)");
  const f = await attachedWorker(temp("canopy-research-worker-"));

  try {
    for (const invalid of [
      { evaluator: "../escape.js" },
      { revision: "HEAD" },
      { candidateJson: "[]" },
      { cache: new Uint8Array([1]) },
    ])
      expect(await f.host.handleCommand(evaluation(workspace, invalid))).toMatchObject({
        ok: false,
        errorCode: "AUTORESEARCH_INVALID",
      });

    expect(await f.host.handleCommand(evaluation(workspace, { evaluator: "untracked.js" }))).toMatchObject({
      ok: false,
      errorCode: "AUTORESEARCH_SNAPSHOT_FAILED",
    });

    const actions = ["link", "cache", "cacheSize", "invalid", "large", "evidence", "error"];

    if (process.platform !== "win32") actions.push("symlink");

    for (const action of actions) {
      const command = evaluation(workspace, {
        revision,
        candidateJson: JSON.stringify({ action }),
        shareCache: action.startsWith("cache"),
      });

      const result = await f.host.handleCommand(command);
      expect(result).toMatchObject({
        ok: false,
        errorCode: action === "error" ? "AUTORESEARCH_EVALUATOR_FAILED" : "AUTORESEARCH_INVALID_OUTPUT",
      });
      expect(result?.errorMessage).not.toContain("private data");
      expect(result?.researchEvaluation).toBeUndefined();
      expect(await f.runtime.runPromise(Journal.use((j) => j.commandResult(command.commandId)))).toBeUndefined();
    }

    const oid = git("hash-object", "-w", "untracked.js");
    git("update-index", "--add", "--cacheinfo", "120000," + oid + ",test/link.js");
    git("commit", "-m", "tracked symlink");
    expect(await f.host.handleCommand(evaluation(workspace, { evaluator: "test/link.js" }))).toMatchObject({
      ok: false,
      errorCode: "AUTORESEARCH_SNAPSHOT_FAILED",
    });
  } finally {
    await f.close();
  }
});

test("preflight verifies a committed evaluator without executing it, then passes literal arguments and sample settings", async () => {
  const marker = join(temp("canopy-research-signal-"), "ran");

  const { workspace, git } = repository(`
    const fs = require("node:fs");
    const env = process.env;
    fs.writeFileSync(${JSON.stringify(marker)}, "ran");
    fs.writeFileSync(env.AUTORESEARCH_METRICS_PATH, JSON.stringify({
      metrics: { ratio: Number(env.AUTORESEARCH_BUDGET_RATIO), repeat: Number(env.AUTORESEARCH_REPETITION) },
      evidence: [env.AUTORESEARCH_STAGE, ...process.argv.slice(2)].join("|")
    }));
  `);

  git("commit", "-m", "committed evaluator");
  const revision = git("rev-parse", "HEAD");
  const f = await attachedWorker(temp("canopy-research-worker-"));
  const evaluatorArgs = ["--eval", "a b", "data $(false)"];

  try {
    const checked = await f.host.handleCommand(evaluation(workspace, { preflight: true, evaluatorArgs }));
    expect(checked).toMatchObject({
      ok: true,
      researchEvaluation: { revision, durationMs: 0, evidence: "", metricsJson: "", cache: new Uint8Array() },
    });

    writeFileSync(join(workspace, "untracked.js"), "process.exit(0)");

    for (const invalid of [{ evaluator: "untracked.js" }, { revision: "0".repeat(40) }])
      expect(await f.host.handleCommand(evaluation(workspace, { preflight: true, ...invalid }))).toMatchObject({
        ok: false,
        errorCode: "AUTORESEARCH_SNAPSHOT_FAILED",
      });

    expect(existsSync(marker)).toBe(false);

    const sample = evaluation(workspace, {
      revision,
      stage: "screen",
      budgetRatio: 0.25,
      repetition: 2,
      evaluatorArgs,
    });

    expect(await f.host.handleCommand(sample)).toMatchObject({
      ok: true,
      researchEvaluation: {
        revision,
        metricsJson: '{"ratio":0.25,"repeat":2}',
        evidence: "screen|--eval|a b|data $(false)",
      },
    });
    expect(existsSync(marker)).toBe(true);
  } finally {
    await f.close();
  }
});

test.skipIf(process.platform === "win32")("preflight refuses an interpreter linked into the checkout", async () => {
  const { workspace, git } = repository("process.exit(1)");
  git("commit", "-m", "fixture");
  const bin = temp("canopy-research-bin-");
  const tool = join(workspace, "tool");
  const marker = join(bin, "ran");
  writeFileSync(tool, '#!/bin/sh\ntouch "$(dirname "$0")/ran"\n', { mode: 0o700 });
  symlinkSync(tool, join(bin, "node"));
  const f = await attachedWorker(temp("canopy-research-worker-"));
  const path = process.env["PATH"];

  try {
    process.env["PATH"] = bin + delimiter + path;
    expect(await f.host.handleCommand(evaluation(workspace, { preflight: true }))).toMatchObject({
      ok: false,
      errorCode: "AUTORESEARCH_EVALUATOR_FAILED",
    });
    expect(existsSync(marker)).toBe(false);
  } finally {
    process.env["PATH"] = path;
    await f.close();
  }
});

test("the worker rejects unsafe or ambiguous edits and requires isolation even for a mutable baseline", async () => {
  const { workspace, git } = repository("process.exit(1)");
  writeFileSync(join(workspace, "test", "data"), "original");
  git("add", "test/data");
  git("commit", "-m", "fixture");
  const revision = git("rev-parse", "HEAD");
  const f = await attachedWorker(temp("canopy-research-worker-"));
  const plan = { revision, mutablePaths: ["test"], protectedPaths: ["test/fixed"], containerImage: "canopy-local" };
  const edit = (path: string, content = "changed") => ({ path, content });

  try {
    for (const invalid of [
      { containerImage: "" },
      { containerImage: "", files: [edit("test/data")] },
      { containerImage: "--privileged" },
      { mutablePaths: ["test/*"] },
      { mutablePaths: ["test/Score.js"] },
      { protectedPaths: ["TEST"] },
      { protectedPaths: ["../outside"] },
      { files: [edit("test/score.js")] },
      { files: [edit("test/FIXED/key")] },
      { files: [edit("testing/data")] },
      { files: [edit("test/data"), edit("private/hidden.py")] },
      { files: [edit("test/../other")] },
      { files: [edit("test/.git/config")] },
      { files: [edit("test/data"), edit("test/DATA")] },
      { files: [edit("test/file"), edit("test/file/nested")] },
      { files: [edit("test/data", "é".repeat(32768)), edit("test/other", "x")] },
      { evaluatorArgs: ["a\0b"] },
      { stage: "screen", budgetRatio: -1 },
      { repetition: 16 },
    ]) {
      const command = evaluation(workspace, { ...plan, ...invalid });
      expect(await f.host.handleCommand(command)).toMatchObject({ ok: false, errorCode: "AUTORESEARCH_INVALID" });
    }

    const alias = evaluation(workspace, { ...plan, files: [edit("test/DATA")] });
    expect(await f.host.handleCommand(alias)).toMatchObject({ ok: false, errorCode: "AUTORESEARCH_SNAPSHOT_FAILED" });
    expect(git("status", "--porcelain")).toBe("");
  } finally {
    await f.close();
  }
});

test("the local full access setting blocks advertisement and dispatch of all evaluation modes", async () => {
  const f = await attachedWorker(temp("canopy-research-worker-"), { fullAccess: false });

  try {
    for (const capability of [
      "autoresearch_v1",
      "autoresearch_v2",
      "autoresearch_files_v1",
      "autoresearch_cleanup_v1",
    ]) {
      expect(workerCapabilities({ fullAccess: false, localWorker: false })).not.toContain(capability);
      expect(workerCapabilities({ fullAccess: true, localWorker: false })).toContain(capability);
    }

    const workspace = realpathSync(temp("canopy-research-checkout-"));

    expect(await f.host.handleCommand(transfer(workspace, { verb: "publish", path: "example" }))).toMatchObject({
      ok: false,
      errorCode: "FULL_ACCESS_DISABLED",
    });
    const cleanup = transfer(workspace, { verb: "remove", ...content(Buffer.alloc(0)) });
    expect(await f.host.handleCommand(cleanup)).toMatchObject({ ok: false, errorCode: "FULL_ACCESS_DISABLED" });

    for (const mode of [
      {},
      { preflight: true, containerImage: "canopy-local" },
      { scenarioJson: "{}" },
      { assetsJson: "{}" },
    ])
      expect(await f.host.handleCommand(evaluation(workspace, mode))).toMatchObject({
        ok: false,
        errorCode: "FULL_ACCESS_DISABLED",
      });
  } finally {
    await f.close();
  }
});

// Opt in with an already installed Linux image containing node on PATH. The worker must never pull it.
const liveImage = process.env["CANOPY_LIVE_RESEARCH_IMAGE"] ?? "";

test.skipIf(process.env["CANOPY_LIVE"] !== "1" || !liveImage)(
  "isolated measurements use read-only Git overlays, a private cache and no host fallback",
  async () => {
    const { workspace, git } = repository(`
      const fs = require("node:fs");
      const env = process.env;
      const interfaces = Object.keys(require("node:os").networkInterfaces());
      const full = env.AUTORESEARCH_STAGE === "full";
      if (full) {
        const sample = env.AUTORESEARCH_DATA_DIR + "/raw/value";
        if (fs.readFileSync(sample,"utf8") !== "source" || fs.existsSync(env.AUTORESEARCH_DATA_DIR + "/other")) process.exit(1);
        try { fs.writeFileSync(sample, "changed"); process.exit(1); } catch {}
        fs.writeFileSync(env.AUTORESEARCH_ARTIFACT_DIR + "/models/value", "saved");
        fs.writeFileSync(env.AUTORESEARCH_ARTIFACT_DIR + "/empty", "");
      } else if (env.AUTORESEARCH_DATA_DIR) process.exit(1);
      if (process.getuid() === 0 || process.cwd() !== "/project" || interfaces.some(name => name !== "lo") ||
          env.CANOPY_LIVE_RESEARCH_IMAGE || fs.existsSync("/var/run/docker.sock") || fs.existsSync(".git") ||
          fs.existsSync("untracked") || (!full && (env.AUTORESEARCH_STAGE !== "screen" || env.AUTORESEARCH_BUDGET_RATIO !== "0.5")) ||
          env.AUTORESEARCH_REPETITION !== "1" || process.argv[2] !== "--network=host") process.exit(1);
      for (const path of ["test/value.js", "test/fixed", env.AUTORESEARCH_CANDIDATE_PATH]) {
        try { fs.writeFileSync(path, "changed"); process.exit(1); } catch {}
      }
      const n = JSON.parse(fs.readFileSync(env.AUTORESEARCH_CANDIDATE_PATH)).n;
      const score = require("./value.js") + Number(fs.readFileSync("test/new/value")) + n;
      fs.writeFileSync(env.AUTORESEARCH_ARTIFACT_DIR + "/report", "temporary");
      fs.appendFileSync(env.AUTORESEARCH_CACHE_PATH, Buffer.from([255]));
      fs.writeFileSync(env.AUTORESEARCH_METRICS_PATH, JSON.stringify({
        metrics: { score }, evidence: fs.readFileSync("test/fixed", "utf8")
      }));
    `);

    writeFileSync(join(workspace, "test", "value.js"), "module.exports = 2");
    writeFileSync(join(workspace, "test", "fixed"), "original");
    git("add", "test");
    git("commit", "-m", "fixture");
    const revision = git("rev-parse", "HEAD");
    writeFileSync(join(workspace, "untracked"), "private");
    writeFileSync(join(workspace, "test", "fixed"), "uncommitted");
    const f = await attachedWorker(temp("canopy-research-worker-"));
    const plan = { revision, mutablePaths: ["test"], protectedPaths: ["test/fixed"], containerImage: liveImage };

    try {
      const missing = evaluation(workspace, {
        ...plan,
        preflight: true,
        containerImage: "canopy-missing-" + crypto.randomUUID(),
      });

      expect(await f.host.handleCommand(missing)).toMatchObject({
        ok: false,
        errorCode: "AUTORESEARCH_EVALUATOR_FAILED",
      });

      expect(await f.host.handleCommand(evaluation(workspace, { ...plan, preflight: true }))).toMatchObject({
        ok: true,
        researchEvaluation: { revision, metricsJson: "" },
      });

      const command = evaluation(workspace, {
        ...plan,
        files: [
          { path: "test/value.js", content: "module.exports = 7" },
          { path: "test/new/value", content: "5" },
        ],
        shareCache: true,
        cache: new Uint8Array([0, 128]),
        candidateJson: '{"n":3}',
        stage: "screen",
        budgetRatio: 0.5,
        repetition: 1,
        evaluatorArgs: ["--network=host"],
      });

      const result = await f.host.handleCommand(command);
      expect(result).toMatchObject({
        ok: true,
        researchEvaluation: { revision, metricsJson: '{"score":15}', evidence: "original" },
      });
      expect(Array.from(result?.researchEvaluation?.cache ?? [])).toEqual([0, 128, 255]);
      const data = Buffer.from("source");
      expect((await f.host.handleCommand(transfer(workspace, { verb: "write", ...content(data) }, data)))?.ok).toBe(
        true,
      );

      const full = await f.host.handleCommand(
        evaluation(workspace, {
          ...plan,
          files: [{ path: "test/new/value", content: "5" }],
          shareCache: true,
          candidateJson: '{"n":3}',
          stage: "full",
          repetition: 1,
          evaluatorArgs: ["--network=host"],
          assetsJson: JSON.stringify({
            scope,
            inputs: [{ path: "raw/value", ...content(data) }],
            outputPaths: ["models/value", "empty", "absent"],
          }),
        }),
      );

      expect(full).toMatchObject({ ok: true });
      expect(parseAssets(full?.researchEvaluation?.assetsJson ?? "")).toEqual([
        { path: "models/value", ...content(Buffer.from("saved")) },
        { path: "empty", ...content(Buffer.alloc(0)) },
      ]);
      expect(readFileSync(join(workspace, "test", "value.js"), "utf8")).toBe("module.exports = 2");
      expect(readFileSync(join(workspace, "test", "fixed"), "utf8")).toBe("uncommitted");
      expect(existsSync(join(workspace, "test", "new"))).toBe(false);
    } finally {
      await f.close();
    }
  },
  30000,
);

test("the worker terminates children left behind by a successful evaluator", async () => {
  const { workspace, git } = repository(`
    const child = require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 10000)"], {stdio: "ignore"});
    child.unref();
    require("node:fs").writeFileSync(process.env.AUTORESEARCH_METRICS_PATH, JSON.stringify({metrics: {pid: child.pid}}));
  `);

  git("commit", "-m", "fixture");
  const f = await attachedWorker(temp("canopy-research-worker-"));

  try {
    const result = await f.host.handleCommand(evaluation(workspace));
    expect(result?.ok).toBe(true);
    const pid = num(parseObject(result?.researchEvaluation?.metricsJson ?? "")["pid"]);
    await waitForProcessStopped(pid);
  } finally {
    await f.close();
  }
}, 10000);

test("disconnect stops the evaluator and descendants, releases update admission and removes the private snapshot", async () => {
  const marker = join(temp("canopy-research-signal-"), "ready");

  const { workspace, git } = repository(`
    const fs = require("node:fs");
    const path = ${JSON.stringify(marker)};
    const child = require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 10000)"], {stdio: "ignore"});
    fs.writeFileSync(path+".tmp", [process.pid,child.pid,process.env.HOME].join("\\n"));
    fs.renameSync(path+".tmp", path);
  `);

  git("commit", "-m", "fixture");
  const f = await attachedWorker(temp("canopy-research-worker-"));
  const command = evaluation(workspace);
  const pending = f.host.handleCommand(command);

  try {
    const deadline = performance.now() + 3000;

    while (!existsSync(marker) && performance.now() < deadline) await Bun.sleep(10);
    expect(existsSync(marker)).toBe(true);
    const [parent, child, home] = readFileSync(marker, "utf8").split("\n");
    expect(f.host.updateIdle()).toBe(false);
    const cleanup = transfer(workspace, { verb: "remove", ...content(Buffer.alloc(0)) });
    expect(await f.host.handleCommand(cleanup)).toMatchObject({ ok: false, errorCode: "AUTORESEARCH_BUSY" });
    expect(await f.host.handleCommand(command, { ...f.link })).toMatchObject({
      ok: false,
      errorCode: "AUTORESEARCH_DISCONNECTED",
    });
    f.host.detach(f.link);
    expect(await pending).toMatchObject({ ok: false, errorCode: "AUTORESEARCH_DISCONNECTED" });
    await Promise.all([waitForProcessStopped(Number(parent)), waitForProcessStopped(Number(child))]);
    expect(existsSync(home!)).toBe(false);
    expect(f.host.updateIdle()).toBe(true);
  } finally {
    await f.close();
    await pending;
  }
}, 12000);

test("large research files resume at the verified worker offset after a restart and remain scoped to one project", async () => {
  const workspace = realpathSync(temp("canopy-research-checkout-"));
  const data = temp("canopy-research-worker-");
  const source = await attachedWorker(temp("canopy-research-source-"));
  let target = await attachedWorker(data);
  const bytes = Buffer.alloc(5 * 1024 ** 2 + 57);

  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
  const file = content(bytes);
  const path = "untracked.bin";
  const size = 512 * 1024;

  try {
    writeFileSync(join(workspace, path), bytes);
    const published = await source.host.handleCommand(transfer(workspace, { verb: "publish", path }));
    expect(parseResult(published?.researchEvaluation?.transferJson ?? "")).toEqual({ ...file, offset: bytes.length });
    writeFileSync(join(workspace, path), "changed");

    const probe = async () => {
      const result = await target.host.handleCommand(transfer(workspace, { verb: "probe", ...file }));

      return parseResult(result?.researchEvaluation?.transferJson ?? "").offset;
    };

    expect(await probe()).toBe(0);
    let offset = 0;

    while (offset < bytes.length) {
      const read = transfer(workspace, { verb: "read", ...file, offset });
      const response = await source.host.handleCommand(read);
      const end = Math.min(offset + size, bytes.length);
      expect(parseResult(response?.researchEvaluation?.transferJson ?? "")).toEqual({ ...file, offset: end });
      const chunk = response?.researchEvaluation?.transferChunk;

      if (!chunk || !bytes.subarray(offset, end).equals(chunk)) throw new Error("Unexpected research chunk.");
      const command = transfer(workspace, { verb: "write", ...file, offset }, chunk);
      const written = await target.host.handleCommand(command);
      expect(parseResult(written?.researchEvaluation?.transferJson ?? "")).toEqual({ ...file, offset: end });
      offset = end;

      if (offset === 2 * size) {
        expect(await source.runtime.runPromise(Journal.use((j) => j.commandResult(read.commandId)))).toBeUndefined();
        expect(await target.runtime.runPromise(Journal.use((j) => j.commandResult(command.commandId)))).toBeUndefined();
        await target.close();
        target = await attachedWorker(data);
        expect(await probe()).toBe(offset);

        for (const attempt of [command, read, transfer(workspace, { verb: "restore", ...file, path })])
          expect(await target.host.handleCommand(attempt)).toMatchObject({
            ok: false,
            errorCode: "AUTORESEARCH_TRANSFER",
          });
        expect(await probe()).toBe(offset);
        expect(existsSync(join(workspace, ".canopy-research"))).toBe(false);
      }
    }

    expect(await probe()).toBe(bytes.length);
    const other = transfer(workspace, { verb: "read", ...file, scope: crypto.randomUUID() });
    expect(await target.host.handleCommand(other)).toMatchObject({ ok: false, errorCode: "AUTORESEARCH_TRANSFER" });
    const restore = transfer(workspace, { verb: "restore", ...file, path: "model/value" });
    const competing = transfer(workspace, { verb: "restore", ...file, path: "model/value" });
    const results = await Promise.all([target.host.handleCommand(restore), target.host.handleCommand(competing)]);
    expect(results.map((result) => result?.ok).sort()).toEqual([false, true]);
    const saved = join(workspace, ".canopy-research", experimentId, "model/value");
    expect(readFileSync(saved).equals(bytes)).toBe(true);
    writeFileSync(saved, "retained");
    expect(await target.host.handleCommand(restore)).toMatchObject({ ok: false, errorCode: "AUTORESEARCH_TRANSFER" });
    expect(readFileSync(saved, "utf8")).toBe("retained");

    const check = await target.host.handleCommand(
      transfer(workspace, { verb: "read", ...file, offset: bytes.length - 57 }),
    );

    expect(bytes.subarray(-57).equals(check?.researchEvaluation?.transferChunk ?? new Uint8Array())).toBe(true);
  } finally {
    await target.close();
    await source.close();
  }
}, 15000);

test("transfers reject path escapes, links, invalid chunks and a corrupted resumed prefix", async () => {
  const workspace = realpathSync(temp("canopy-research-checkout-"));
  const outside = temp("canopy-research-external-");
  const data = temp("canopy-research-worker-");
  const f = await attachedWorker(data);
  const file = content(Buffer.from("ab"));
  const empty = content(Buffer.alloc(0));
  const send = (command: ReturnType<typeof transfer>) => f.host.handleCommand(command);

  const write = (text: string, offset: number) =>
    transfer(workspace, { verb: "write", ...file, offset }, Buffer.from(text));

  try {
    for (const path of [
      "../outside",
      "a/../outside",
      "a\\..\\outside",
      "/root",
      "C:/root",
      ".git/config",
      ".env",
      "keys/private",
      "thread-secrets/value",
    ]) {
      expect(await send(transfer(workspace, { verb: "publish", path }))).toMatchObject({
        errorCode: "AUTORESEARCH_INVALID",
      });
      expect(await send(transfer(workspace, { verb: "restore", path, ...file }))).toMatchObject({
        errorCode: "AUTORESEARCH_INVALID",
      });
    }

    for (const invalid of [
      transfer(workspace, { verb: "read", ...file, scope: ".." }),
      transfer(workspace, { verb: "probe", ...file, digest: "../outside" }),
      transfer(workspace, { verb: "probe", ...file, bytes: 16 * 1024 ** 3 + 1 }),
      transfer(workspace, { verb: "read", ...file }, Buffer.from("x")),
      transfer(workspace, { verb: "write", ...file, bytes: 1024 ** 2 }, Buffer.alloc(512 * 1024 + 1)),
      write("too long", 0),
      evaluation(workspace, { transferJson: JSON.stringify({ scope, verb: "publish", path: "input" }) }),
      evaluation(workspace, { transferChunk: Buffer.from("x") }),
      evaluation(workspace, { scenarioJson: "{}", assetsJson: "{}" }),
    ])
      expect(await send(invalid)).toMatchObject({ ok: false, errorCode: "AUTORESEARCH_INVALID" });

    const probe = async (asset: ReturnType<typeof content>) => {
      const result = await send(transfer(workspace, { verb: "probe", ...asset }));

      return parseResult(result?.researchEvaluation?.transferJson ?? "").offset;
    };

    expect(await probe(empty)).toBe(-1);
    expect((await send(transfer(workspace, { verb: "write", ...empty })))?.ok).toBe(true);
    expect(await probe(empty)).toBe(0);
    expect((await send(write("c", 0)))?.ok).toBe(true);
    expect(await probe(file)).toBe(1);
    expect(await send(write("b", 1))).toMatchObject({ ok: false, errorCode: "AUTORESEARCH_TRANSFER" });
    expect(await probe(file)).toBe(0);
    expect((await send(write("ab", 0)))?.ok).toBe(true);

    const other = join(outside, "file");
    writeFileSync(other, "private contents");
    linkSync(other, join(workspace, "linked"));
    symlinkSync(outside, join(workspace, "redirect"), "junction");
    const base = join(workspace, ".canopy-research", experimentId);
    mkdirSync(base, { recursive: true });
    symlinkSync(outside, join(base, "nested"), "junction");

    for (const command of [
      transfer(workspace, { verb: "publish", path: "linked" }),
      transfer(workspace, { verb: "publish", path: "redirect/file" }),
      transfer(workspace, { verb: "restore", ...file, path: "nested/new" }),
    ]) {
      const result = await send(command);
      expect(result).toMatchObject({ ok: false, errorCode: "AUTORESEARCH_TRANSFER" });
      expect(result?.errorMessage).not.toContain(outside);
      expect(result?.researchEvaluation).toBeUndefined();
    }

    const otherScope = crypto.randomUUID();
    symlinkSync(outside, join(data, "autoresearch-files-v1", otherScope), "junction");
    expect(
      await send(transfer(workspace, { verb: "write", scope: otherScope, ...file }, Buffer.from("ab"))),
    ).toMatchObject({ ok: false, errorCode: "AUTORESEARCH_TRANSFER" });
    expect(existsSync(join(outside, file.digest))).toBe(false);
    expect(existsSync(join(outside, "new"))).toBe(false);
    expect(readFileSync(other, "utf8")).toBe("private contents");
  } finally {
    await f.close();
  }
});

test("cleanup removes only scoped private copies and partial uploads even after the checkout disappears", async () => {
  const workspace = realpathSync(temp("canopy-research-checkout-"));
  const data = temp("canopy-research-worker-");
  const f = await attachedWorker(data);
  const other = crypto.randomUUID();
  const path = "source.bin";
  const bytes = Buffer.from("pinned");
  const asset = content(bytes);
  const remove = { verb: "remove", ...asset } satisfies Omit<ResearchTransfer, "scope">;
  const cache = join(data, "autoresearch-files-v1", scope, asset.digest);
  const send = (command: ReturnType<typeof transfer>) => f.host.handleCommand(command);
  const missing = join(workspace, "missing");

  try {
    writeFileSync(join(workspace, path), bytes);

    for (const id of [scope, other])
      expect((await send(transfer(workspace, { verb: "publish", scope: id, path })))?.ok).toBe(true);

    expect((await send(transfer(workspace, { verb: "restore", ...asset, path })))?.ok).toBe(true);

    for (const invalid of [
      transfer(workspace, { ...remove, path }),
      transfer(workspace, { ...remove, offset: 0 }),
      transfer(workspace, { ...remove, digest: "../outside" }),
      transfer(workspace, { ...remove, scope: ".." }),
      transfer(workspace, remove, Buffer.from("x")),
      evaluation(workspace, { transferJson: JSON.stringify({ scope, ...remove }) }),
    ])
      expect(await send(invalid)).toMatchObject({ ok: false, errorCode: "AUTORESEARCH_INVALID" });

    expect(await send(transfer(workspace, { ...remove, bytes: 1 }))).toMatchObject({
      ok: false,
      errorCode: "AUTORESEARCH_TRANSFER",
    });
    expect(readFileSync(cache)).toEqual(bytes);

    // The gateway can time out before a removal reaches the worker. A publication
    // on that link follows it in delivery order. A previous link has no authority.
    const [removed, published] = await Promise.all([
      send(transfer(missing, remove)),
      send(transfer(workspace, { verb: "publish", path })),
    ]);

    expect(removed?.ok && published?.ok).toBe(true);
    expect(await f.host.handleCommand(transfer(missing, remove), { ...f.link })).toMatchObject({
      ok: false,
      errorCode: "AUTORESEARCH_DISCONNECTED",
    });
    expect(readFileSync(cache)).toEqual(bytes);

    const purge = async () => {
      const result = await send(transfer(missing, remove));
      expect(parseResult(result?.researchEvaluation?.transferJson ?? "")).toEqual({ ...asset, offset: -1 });
      expect(existsSync(cache)).toBe(false);
    };

    await purge();
    await purge();
    expect(readFileSync(join(workspace, path))).toEqual(bytes);
    expect(readFileSync(join(workspace, ".canopy-research", experimentId, path))).toEqual(bytes);
    expect(readFileSync(join(data, "autoresearch-files-v1", other, asset.digest))).toEqual(bytes);
    expect((await send(transfer(workspace, { verb: "write", ...asset }, bytes.subarray(0, 1))))?.ok).toBe(true);
    const part = cache + "." + asset.bytes + ".part";
    expect(readFileSync(part)).toEqual(bytes.subarray(0, 1));
    await purge();
    expect(existsSync(part)).toBe(false);

    linkSync(join(workspace, path), cache);
    expect(await send(transfer(workspace, remove))).toMatchObject({ ok: false, errorCode: "AUTORESEARCH_TRANSFER" });
    expect(readFileSync(cache)).toEqual(bytes);
  } finally {
    await f.close();
  }
});

test("native measurements expose only pinned copies and capture only selected regular output files", async () => {
  const { workspace, git } = repository(`
    const fs = require("node:fs");
    const e = process.env;
    const out = e.AUTORESEARCH_ARTIFACT_DIR;
    fs.writeFileSync(out + "/unlisted", "ignored");
    const mode = process.argv[2];
    if (mode === "plain") {
      if (e.AUTORESEARCH_DATA_DIR) process.exit(1);
    } else {
      const input = e.AUTORESEARCH_DATA_DIR + "/raw/in";
      if (fs.readFileSync(input, "utf8") !== "pinned" || fs.existsSync(e.AUTORESEARCH_DATA_DIR + "/raw/other")) process.exit(1);
      fs.writeFileSync(input, "changed");
      if (mode === "linked") fs.symlinkSync(e.AUTORESEARCH_DATA_DIR + "/raw", out + "/selected", "junction");
      else {
        fs.mkdirSync(out + "/selected");
        if (mode === "hard") fs.linkSync(input, out + "/selected/in");
        else fs.writeFileSync(out + "/selected/in", "result");
      }
    }
    fs.writeFileSync(e.AUTORESEARCH_METRICS_PATH, JSON.stringify({ metrics: { score: 1 } }));
  `);

  git("commit", "-m", "fixture");
  const f = await attachedWorker(temp("canopy-research-worker-"));
  const data = Buffer.from("pinned");
  const file = content(data);
  const asset = { path: "raw/in", ...file };
  const files = { scope, inputs: [asset], outputPaths: ["selected/in", "missing"] };

  try {
    expect((await f.host.handleCommand(transfer(workspace, { verb: "write", ...file }, data)))?.ok).toBe(true);
    const plain = await f.host.handleCommand(evaluation(workspace, { evaluatorArgs: ["plain"] }));
    expect(plain).toMatchObject({ ok: true, researchEvaluation: { assetsJson: "" } });

    for (const changes of [
      { inputs: [asset, { ...asset, path: "RAW/IN" }] },
      { inputs: [asset, { ...asset, path: "raw" }] },
      { outputPaths: ["../metrics.json"] },
      { outputPaths: ["model", "model/value"] },
    ]) {
      const command = evaluation(workspace, { assetsJson: JSON.stringify({ ...files, ...changes }) });
      expect(await f.host.handleCommand(command)).toMatchObject({ errorCode: "AUTORESEARCH_INVALID" });
    }

    const measure = (mode: string) =>
      f.host.handleCommand(evaluation(workspace, { assetsJson: JSON.stringify(files), evaluatorArgs: [mode] }));

    for (const mode of ["linked", "hard"])
      expect(await measure(mode)).toMatchObject({ ok: false, errorCode: "AUTORESEARCH_INVALID_OUTPUT" });
    const result = await measure("copy");
    expect(parseAssets(result?.researchEvaluation?.assetsJson ?? "")).toEqual([
      { path: "selected/in", ...content(Buffer.from("result")) },
    ]);

    const read = async (text: string) =>
      f.host.handleCommand(transfer(workspace, { verb: "read", ...content(Buffer.from(text)) }));

    expect(Buffer.from((await read("result"))?.researchEvaluation?.transferChunk ?? []).toString()).toBe("result");
    expect(await read("ignored")).toMatchObject({ ok: false, errorCode: "AUTORESEARCH_TRANSFER" });
  } finally {
    await f.close();
  }
});
