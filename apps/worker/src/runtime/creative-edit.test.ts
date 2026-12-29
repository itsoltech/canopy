import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { CommandSchema } from "@canopy/contracts";
import { parseCreativePreview, parseCreativeResult, type CreativeAction } from "@canopy/domain/creative-preview";
import { tempDirs, waitForProcessStopped } from "@canopy/testing";
import { Journal } from "../journal/index.ts";
import { fileRoot } from "../files/file-root.ts";
import { browserHome } from "../providers/codex/browser-only.ts";
import { attachedWorker } from "./link.test-support.ts";

const temp = tempDirs();

function preview() {
  const workspace = realpathSync(temp("canopy-creative-workspace-"));
  const threadId = crypto.randomUUID();
  const path = "./title.creative.json";
  const revision = "a".repeat(32);

  writeFileSync(
    join(workspace, path),
    JSON.stringify({
      schemaVersion: 1,
      composition: "Title",
      revision,
      fps: 24,
      width: 1920,
      height: 1080,
      durationInFrames: 240,
      from: 60,
      to: 144,
      layers: "unavailable",
    }),
  );

  return { workspace, threadId, path, revision };
}

test("the worker permits inspection without full access, refuses execution and keeps Creative results off the journal", async () => {
  const { workspace, threadId, path, revision } = preview();
  const worker = await attachedWorker(temp("canopy-creative-worker-"), { fullAccess: false });

  const run = async (action: CreativeAction) => {
    const commandId = crypto.randomUUID();

    const command = create(CommandSchema, {
      commandId,
      kind: { case: "creativeEdit", value: { threadId, workspace, path, actionJson: JSON.stringify(action) } },
    });

    const result = await worker.host.handleCommand(command);
    expect(await worker.runtime.runPromise(Journal.use((j) => j.commandResult(commandId)))).toBeUndefined();

    return result;
  };

  try {
    const result = await run({ kind: "inspect", revision });
    expect(result?.ok).toBe(true);
    const inspection = parseCreativeResult(result?.creativeEdit?.resultJson ?? "");

    if (inspection.kind !== "inspection") throw new Error("Missing inspection");
    expect(inspection.revision).toBe(revision);
    expect(await run({ kind: "inspect", revision: "b".repeat(32) })).toMatchObject({
      ok: false,
      errorCode: "FILE_CHANGED",
    });

    const start = await run({
      kind: "start",
      revision,
      rootIdentity: inspection.rootIdentity,
      recipe: { entry: "./src/index.ts", scale: 1 },
      trusted: true,
    });

    expect(start).toMatchObject({ ok: false, errorCode: "FULL_ACCESS_DISABLED" });
  } finally {
    await worker.close();
  }
});

// Keep the real worker, CLI and process tree. Only the project's rendering dependency is replaced.
async function renderFixture(mode: "hold" | "finish") {
  const { workspace, threadId, path, revision } = preview();
  writeFileSync(join(workspace, `creative-${revision}.creative.json`), readFileSync(join(workspace, path)));
  const modules = join(workspace, "node_modules", "@remotion");
  mkdirSync(join(modules, "renderer"), { recursive: true });
  mkdirSync(join(modules, "cli"));
  writeFileSync(join(workspace, "package.json"), "{}");
  writeFileSync(join(workspace, "index.ts"), "");
  writeFileSync(join(modules, "cli/package.json"), JSON.stringify({ version: "4.0.0" }));
  writeFileSync(
    join(modules, "renderer/index.js"),
    `
    exports.ensureBrowser = async () => undefined;
    exports.RenderInternals = {
      internalRenderMedia() {
        require('node:fs').writeFileSync(process.argv[5], 'fixture');
      }
    };
  `,
  );
  writeFileSync(join(modules, "renderer/client.js"), "exports.BrowserSafeApis = { options: {} };");
  writeFileSync(
    join(modules, "cli/index.js"),
    `
    exports.cli = async () => {
      const fs = require('node:fs');
      fs.writeFileSync('pid', String(process.ppid));
      fs.writeFileSync('renderer', String(process.pid));
      fs.renameSync('renderer', 'running');
      if (${mode === "hold"}) {
        process.once('SIGINT', () => process.exit(130));
        await new Promise(resolve => setTimeout(resolve, 30000));
        return;
      }
      await require('@remotion/renderer').RenderInternals.internalRenderMedia({
        composition: {id: 'Title', fps: 24, width: 1920, height: 1080, durationInFrames: 240},
        scale: 1, frameRange: [60, 143], serveUrl: process.cwd()
      });
    };
  `,
  );

  const worker = await attachedWorker(temp("canopy-creative-worker-"), { fullAccess: true });
  const { host } = worker;

  const edit = (action: CreativeAction) =>
    host.handleCommand(
      create(CommandSchema, {
        commandId: crypto.randomUUID(),
        kind: { case: "creativeEdit", value: { workspace, threadId, path, actionJson: JSON.stringify(action) } },
      }),
    );

  const start = () =>
    edit({
      kind: "start",
      revision,
      rootIdentity: fileRoot(workspace),
      recipe: { entry: "./index.ts", scale: 1 },
      trusted: true,
    });

  return { ...worker, threadId, workspace, path, revision, start, edit };
}

test("the worker refuses to render a browser-only thread even after losing its in-memory binding", async () => {
  const worker = await renderFixture("finish");
  const { host, threadId } = worker;

  try {
    mkdirSync(browserHome(host.storage.ctx.state.options.dataDir, threadId), { recursive: true });
    expect(await worker.start()).toMatchObject({ ok: false, errorCode: "BROWSER_ONLY_UNAVAILABLE" });
    expect(host.updateIdle()).toBe(true);
  } finally {
    await worker.close();
  }
});

test("disconnect during Creative source preparation prevents a late process launch", async () => {
  const scope = preview();
  const worker = await attachedWorker(temp("canopy-creative-worker-"));
  const { host, link } = worker;
  const entered = Promise.withResolvers<AbortSignal>();
  const release = Promise.withResolvers<void>();
  let launched = false;

  const pending = host.storage.ctx.state.creativeRenders
    .start(scope, async (_root, signal) => {
      entered.resolve(signal);
      await release.promise;

      return {
        changed: false,
        run: async () => {
          launched = true;

          return undefined;
        },
      };
    })
    .catch((error: Error) => error);

  try {
    const signal = await entered.promise;
    host.detach(link);
    expect(signal.aborted).toBe(true);
    expect(host.updateIdle()).toBe(false);
    release.resolve();
    expect(await pending).toBe(signal.reason);
    expect(launched).toBe(false);
    expect(host.updateIdle()).toBe(true);
  } finally {
    release.resolve();
    await pending;
    await worker.close();
  }
});

test("a completed Creative render releases its IPC channel and worker admission without cancellation", async () => {
  const worker = await renderFixture("finish");
  const { workspace, host, path, revision } = worker;

  try {
    const result = await worker.start();
    const job = parseCreativeResult(result?.creativeEdit?.resultJson ?? "");

    if (job.kind !== "job") throw new Error("Missing render job");
    const deadline = performance.now() + 10_000;

    // The host releases this admission only after both CLI close and IPC disconnect.
    // Do not call cancel or close the worker to make either event happen.
    while (!host.updateIdle() && performance.now() < deadline) await Bun.sleep(20);
    expect(host.updateIdle()).toBe(true);

    const current = parseCreativePreview(readFileSync(join(workspace, path), "utf8"));
    expect(current.previous).toBe(revision);
    const status = await worker.edit({ kind: "status", id: job.id });
    expect(parseCreativeResult(status?.creativeEdit?.resultJson ?? "")).toMatchObject({
      id: job.id,
      state: "ready",
      revision: current.revision,
    });
    await waitForProcessStopped(Number(readFileSync(join(workspace, "pid"), "utf8")));
    await waitForProcessStopped(Number(readFileSync(join(workspace, "running"), "utf8")));
  } finally {
    await worker.close();
  }
}, 25_000);

test("a live Creative render fences transfers and updates until unload stops its process tree", async () => {
  const worker = await renderFixture("hold");
  const { workspace, threadId, host, start, edit } = worker;
  const marker = join(workspace, "running");

  try {
    const result = await start();
    expect(result?.ok).toBe(true);
    const job = parseCreativeResult(result?.creativeEdit?.resultJson ?? "");

    if (job.kind !== "job") throw new Error("Missing render job");
    const deadline = performance.now() + 10_000;

    while (!existsSync(marker) && !host.updateIdle() && performance.now() < deadline) await Bun.sleep(20);
    expect(existsSync(marker)).toBe(true);
    const pid = Number(readFileSync(marker, "utf8"));
    expect(host.updateIdle()).toBe(false);
    expect((await host.updateWork()).admissions).toBe(1);

    const transfer = await host.handleCommand(
      create(CommandSchema, {
        commandId: crypto.randomUUID(),
        kind: { case: "threadTransfer", value: { action: { case: "export", value: { cwd: workspace } } } },
      }),
    );

    expect(transfer).toMatchObject({ ok: false, errorCode: "CREATIVE_BUSY" });
    host.setUpdateDraining(true);
    expect(await start()).toMatchObject({ ok: false, errorCode: "WORKER_DRAINING" });

    const unload = await host.handleCommand(
      create(CommandSchema, {
        commandId: crypto.randomUUID(),
        kind: { case: "unloadThread", value: { threadId } },
      }),
    );

    expect(unload?.ok).toBe(true);
    expect(host.updateIdle()).toBe(true);
    const status = await edit({ kind: "status", id: job.id });
    expect(parseCreativeResult(status?.creativeEdit?.resultJson ?? "")).toMatchObject({
      id: job.id,
      state: "cancelled",
    });
    await waitForProcessStopped(pid);
  } finally {
    await worker.close();
  }
}, 25_000);
