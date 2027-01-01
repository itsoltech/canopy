import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tempDirs } from "@canopy/testing";
import { fileRoot } from "../files/file-root.ts";
import { captureInputs, folderIdentity, type EditGuard } from "./edit-guard.ts";
import { currentPreview, publishPreview } from "./publish.ts";

const temp = tempDirs();

const metadata = {
  composition: "Overture",
  fps: 24,
  width: 1920,
  height: 1080,
  durationInFrames: 240,
  from: 60,
  to: 144,
  layers: "detected",
} as const;

function stage(root: string, name: string) {
  const folder = join(root, name);
  mkdirSync(folder);
  const video = join(folder, "video.mp4");
  const layers = join(folder, "layers.jsonl");
  writeFileSync(video, name);

  return { folder, video, layers };
}

test("a missing layer file during publication keeps the last playable revision and leaves no orphaned video", () => {
  const root = temp("canopy-creative-publish-");
  const path = join(root, "preview.creative.json");
  const first = stage(root, "first");
  const interrupted = stage(root, "interrupted");
  const next = stage(root, "next");
  writeFileSync(first.layers, "");
  writeFileSync(next.layers, "");
  const { revision } = publishPreview(path, first, metadata);
  const original = readFileSync(path, "utf8");
  const files = readdirSync(root).sort();

  expect(() => publishPreview(path, interrupted, metadata)).toThrow(/ENOENT/);
  expect(readFileSync(path, "utf8")).toBe(original);
  expect(readdirSync(root).sort()).toEqual(files);
  expect(publishPreview(path, next, metadata).previous).toBe(revision);
  expect(readFileSync(join(root, `creative-${revision}.creative.json`), "utf8")).toBe(original);
  expect(readFileSync(join(root, `creative-${revision}.mp4`), "utf8")).toBe("first");
});

test("a preview never removes an unrelated file at the publication lock path", () => {
  const root = temp("canopy-creative-lock-");
  const lock = join(root, ".creative-preview.lock");
  writeFileSync(lock, "unrelated");
  const render = stage(root, "cut");
  writeFileSync(render.layers, "");

  expect(() => publishPreview(join(root, "cut.creative.json"), render, metadata)).toThrow(
    "lock path is already in use",
  );
  expect(readFileSync(lock, "utf8")).toBe("unrelated");
});

function pendingRender() {
  const root = realpathSync(temp("canopy-creative-guard-"));
  const project = join(root, "project");
  const entry = join(project, "entry.tsx");
  const props = join(root, "props.json");
  const folder = join(root, "previews");
  const path = join(folder, "preview.creative.json");
  mkdirSync(project);
  mkdirSync(folder);
  writeFileSync(join(project, "package.json"), "{}");
  writeFileSync(entry, "export const Scene = () => <div>One</div>;");
  writeFileSync(props, '{"title":"First"}');
  const first = stage(folder, "first");
  const pending = stage(folder, "pending");
  writeFileSync(first.layers, "");
  writeFileSync(pending.layers, "");
  const { revision } = publishPreview(path, first, metadata);
  const guard = { revision, rootIdentity: fileRoot(root), inputs: captureInputs(root, project, entry, props, path) };
  const staged = { ...pending, identity: folderIdentity(pending.folder) };

  // The render process uses its own working directory as the workspace for the guard.
  function publish(expected: EditGuard, cleanup = false) {
    const script = `
      import { publishPreview } from ${JSON.stringify(import.meta.resolve("./publish.ts"))};
      import { parseEditGuard } from ${JSON.stringify(import.meta.resolve("./edit-guard.ts"))};
      import { removeEditStage } from ${JSON.stringify(import.meta.resolve("./edit-staging.ts"))};
      const [path, staged, metadata, cleanup] = JSON.parse(process.argv[1]);
      const guard = parseEditGuard(process.argv[2]);
      try {
        publishPreview(path, staged, metadata, guard);
      } catch (error) {
        if (error.code !== "FILE_CHANGED") throw error;
        console.log(error.message);
      } finally {
        if (cleanup) removeEditStage(path, guard, staged, true);
      }
    `;

    const args = JSON.stringify([path, staged, metadata, cleanup]);
    const child = Bun.spawnSync([process.execPath, "-e", script, args, JSON.stringify(expected)], { cwd: root });
    expect(child.exitCode, child.stderr.toString()).toBe(0);

    return child.stdout.toString().trim();
  }

  return { root, path, guard, publish, project, entry, props, folder, staged };
}

test("a late render cannot replace a newer published preview", () => {
  const { folder, path, guard, publish } = pendingRender();
  const newer = stage(folder, "newer");
  writeFileSync(newer.layers, "");
  publishPreview(path, newer, metadata);
  const current = readFileSync(path, "utf8");
  const files = readdirSync(folder).sort();

  expect(publish(guard)).toContain("newer preview");
  expect(readFileSync(path, "utf8")).toBe(current);
  expect(readdirSync(folder).sort()).toEqual(files);
});

test("publication checks the saved source again even when the preview revision still matches", () => {
  const { root, folder, path, guard, publish } = pendingRender();
  const source = join(root, "Title.tsx");
  const original = "export const Title = () => <h1>One</h1>;";
  writeFileSync(source, original);
  const saved = { path: "./Title.tsx", sha256: createHash("sha256").update(original).digest("hex") };
  const current = readFileSync(path, "utf8");
  const files = readdirSync(folder).sort();

  writeFileSync(source, original.replace("One", "Two"));
  expect(publish({ ...guard, saved })).toContain("file changed on disk");
  expect(readFileSync(path, "utf8")).toBe(current);
  expect(readdirSync(folder).sort()).toEqual(files);

  writeFileSync(source, original);
  expect(publish({ ...guard, saved })).toBe("");
  expect(currentPreview(path)?.previous).toBe(guard.revision);
});

test("editing the entry authorizes only the bytes saved after the initial capture", () => {
  const { entry, path, guard, publish, staged } = pendingRender();
  const updated = "export const Scene = () => <div>Two</div>;";
  const saved = { path: "./project/entry.tsx", sha256: createHash("sha256").update(updated).digest("hex") };
  expect(publish({ ...guard, saved })).toContain("file changed on disk");
  expect(currentPreview(path)?.revision).toBe(guard.revision);
  writeFileSync(entry, updated);
  expect(publish({ ...guard, saved }, true)).toBe("");
  expect(currentPreview(path)?.previous).toBe(guard.revision);
  expect(existsSync(staged.folder)).toBe(false);
});

test("the CLI rejects a change after project discovery starts and before Remotion runs", () => {
  const { root, project, guard, folder, path } = pendingRender();
  const pkg = join(project, "node_modules", "@remotion", "cli");
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, "package.json"), '{"version":"4.0.552"}');
  const files = readdirSync(folder).sort();

  const script = `
    import { writeFileSync } from "node:fs";
    import { createPreview } from ${JSON.stringify(import.meta.resolve("./cli.ts"))};
    import { parseEditGuard } from ${JSON.stringify(import.meta.resolve("./edit-guard.ts"))};
    const guard = parseEditGuard(process.argv[1]);
    const { entry, props, out } = guard.inputs;
    const render = createPreview({
      entry: entry.path, props: props.path, out, composition: "Overture", scale: 1, guard,
    }, new AbortController().signal);
    // The synchronous preflight has finished. Discovery is awaiting the CLI manifest.
    writeFileSync(props.path, '{"title":"Second"}');
    try {
      await render;
    } catch (error) {
      if (error.code !== "FILE_CHANGED") throw error;
      console.log(error.message);
    }
  `;

  const child = Bun.spawnSync([process.execPath, "-e", script, JSON.stringify(guard)], { cwd: root });
  expect(child.exitCode, child.stderr.toString()).toBe(0);
  expect(child.stdout.toString()).toContain("file changed on disk");
  expect(currentPreview(path)?.revision).toBe(guard.revision);
  expect(readdirSync(folder).sort()).toEqual(files);
});

test.each(["entry", "props"] as const)("a concurrent %s edit blocks publication of the finished render", (key) => {
  const fixture = pendingRender();
  writeFileSync(fixture[key], readFileSync(fixture[key], "utf8").replace(/One|First/, "Other"));
  expect(fixture.publish(fixture.guard)).toContain("file changed on disk");
  expect(currentPreview(fixture.path)?.revision).toBe(fixture.guard.revision);
});

test.each(["project", "folder"] as const)("replacing the %s with an identical copy blocks publication", (key) => {
  const fixture = pendingRender();
  const dir = fixture[key];

  if (key === "folder") renameSync(fixture.staged.folder, join(fixture.root, "pending"));
  renameSync(dir, dir + ".old");
  cpSync(dir + ".old", dir, { recursive: true });

  if (key === "folder") {
    // Only the parent changed. The stage still has its original identity.
    renameSync(join(fixture.root, "pending"), fixture.staged.folder);
    writeFileSync(join(dir, ".creative-preview.lock"), "unrelated");
  }

  expect(fixture.publish(fixture.guard)).toContain("file changed on disk");
  expect(currentPreview(fixture.path)?.revision).toBe(fixture.guard.revision);
});

test("a substituted video with another hard link is neither published nor deleted", () => {
  const { root, staged, path, guard, publish } = pendingRender();
  const original = join(root, "unrelated.mp4");
  renameSync(staged.video, original);
  linkSync(original, staged.video);
  expect(publish(guard, true)).toContain("hard links");
  expect(readFileSync(staged.video, "utf8")).toBe("pending");
  expect(currentPreview(path)?.revision).toBe(guard.revision);
});

test.each(["directory", "symlink"] as const)("publication and cleanup leave a replacement staging %s alone", (kind) => {
  const { staged, path, guard, publish } = pendingRender();
  renameSync(staged.folder, staged.folder + ".old");

  if (kind === "directory") mkdirSync(staged.folder);
  else symlinkSync(staged.folder + ".old", staged.folder, process.platform === "win32" ? "junction" : "dir");
  writeFileSync(staged.video, "belongs to someone else");
  writeFileSync(staged.layers, "");
  expect(publish(guard, true)).toContain("file changed on disk");
  expect(readFileSync(staged.video, "utf8")).toBe("belongs to someone else");
  expect(currentPreview(path)?.revision).toBe(guard.revision);
});
