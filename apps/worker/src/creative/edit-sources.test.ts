import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CreativeAction } from "@canopy/domain/creative-preview";
import { tempDirs } from "@canopy/testing";
import { fileRoot } from "../files/file-root.ts";
import { applySource, inspectRecipe, inspectSources } from "./edit-sources.ts";

const temp = tempDirs();
const revision = "a".repeat(32);
const manifest = "./out/title.creative.json";

const preview = {
  schemaVersion: 1,
  composition: "Title",
  revision,
  fps: 24,
  width: 1920,
  height: 1080,
  durationInFrames: 240,
  from: 60,
  to: 144,
  layers: "detected",
};

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const title = "\ufeff// 🎬\r\nexport const Title = ({text}) => <h1 style={{fontSize: 24}}>{text}</h1>;\r\n";
const scene = 'const scene = <><Title text="First" /><Title text="Second" /></>;';
const offset = title.indexOf("<h1");
const owner = scene.lastIndexOf("<Title");

const header = {
  schemaVersion: 1,
  root: "..",
  files: [
    { path: "src/Title.tsx", sha256: sha(title) },
    { path: "src/index.tsx", sha256: sha(scene) },
  ],
  entry: "src/index.tsx",
  props: "settings.json",
  scale: 0.5,
};

const recipe = { entry: "./src/index.tsx", props: "./settings.json", scale: 0.5 };

const editOwner = {
  row: 2,
  role: "owner",
  path: "./src/index.tsx",
  sha256: sha(scene),
  offset: owner,
  changes: { text: "New" },
} as const;

function fixture() {
  const dir = temp("canopy-creative-source-");
  const root = join(dir, "project");
  const source = join(root, "src/Title.tsx");
  const entry = join(root, "src/index.tsx");
  const output = join(root, manifest);
  const layers = join(root, "out", `creative-${revision}.layers.jsonl`);
  const sources = join(root, "out", `creative-${revision}.sources.jsonl`);
  mkdirSync(join(root, "out"), { recursive: true });
  mkdirSync(join(root, "src"));
  writeFileSync(source, title);
  writeFileSync(entry, scene);
  writeFileSync(output, JSON.stringify(preview));
  writeFileSync(join(root, "settings.json"), "{}");

  const rows = ["Intro", "First", "Second"].map((name) =>
    JSON.stringify({ name, type: "title", from: 0, durationInFrames: 240 }),
  );

  writeFileSync(layers, rows.join("\n"));

  const save = (metadata = header) =>
    writeFileSync(
      sources,
      [metadata, null, [0, offset, 1, scene.indexOf("<Title")], [0, offset, 1, owner]]
        .map((row) => JSON.stringify(row))
        .join("\r\n"),
    );

  save();

  const edit = {
    row: 2,
    role: "layer",
    path: "./src/Title.tsx",
    sha256: sha(title),
    offset,
    changes: { fontSize: 36 },
  } as const;

  const start = { kind: "start", revision, recipe, trusted: true, rootIdentity: fileRoot(root), edit } as const;
  const inspect = () => inspectSources(root, manifest, revision, 2);
  const apply = (action: Extract<CreativeAction, { kind: "start" }> = start) => applySource(root, manifest, action);

  return { dir, root, entry, source, output, layers, sources, save, edit, start, inspect, apply };
}

test("a raw row after an unmapped layer resolves a shared JSX element and its distinct owner", async () => {
  const { root, entry, source, inspect, apply, start } = fixture();
  const result = await inspect();
  expect(result.recipe).toEqual(recipe);
  expect(result.rootIdentity).toBe(fileRoot(root));
  expect(result.targets).toMatchObject([
    {
      role: "layer",
      path: "./src/Title.tsx",
      offset,
      sha256: sha(title),
      line: 2,
      occurrences: 2,
      values: { fontSize: 24 },
    },
    {
      role: "owner",
      path: "./src/index.tsx",
      offset: owner,
      sha256: sha(scene),
      line: 1,
      occurrences: 1,
      values: { text: "Second" },
    },
  ]);
  const next = scene.replace('"Second"', '{"New"}');
  expect(await apply({ ...start, edit: editOwner })).toBe(sha(next));
  expect(readFileSync(entry, "utf8")).toBe(next);
  expect(readFileSync(source, "utf8")).toBe(title);
});

test("a source write preserves the BOM and checks both the rendered hash and the current file", async () => {
  const { apply, source, edit, start } = fixture();
  const next = title.replace("24", "36");
  expect(await apply()).toBe(sha(next));
  expect(readFileSync(source, "utf8")).toBe(next);
  await expect(apply()).rejects.toThrow("no longer matches");
  await expect(apply({ ...start, edit: { ...edit, sha256: sha(next), changes: { fontSize: 48 } } })).rejects.toThrow(
    "no longer matches",
  );
  expect(readFileSync(source, "utf8")).toBe(next);
});

test("an edit cannot substitute a different row, target, root or preview revision", async () => {
  const { apply, source, start, edit, output } = fixture();

  for (const changed of [
    { row: 0 },
    { role: "owner" },
    { path: "./src/index.tsx" },
    { offset: offset + 1 },
    { sha256: sha("other") },
  ] as const)
    await expect(apply({ ...start, edit: { ...edit, ...changed } })).rejects.toThrow("no longer matches");

  await expect(apply({ ...start, rootIdentity: sha("other root") })).rejects.toThrow("working directory changed");
  writeFileSync(output, JSON.stringify({ ...preview, revision: "b".repeat(32) }));
  await expect(apply()).rejects.toThrow("preview changed");
  expect(readFileSync(source, "utf8")).toBe(title);
});

test("an owner prop that does not match the title cannot be read or changed through that row", async () => {
  const { inspect, apply, start, entry, layers } = fixture();
  writeFileSync(layers, readFileSync(layers, "utf8").replace("Second", "Different"));
  expect((await inspect()).targets.map((item) => item.role)).toEqual(["layer"]);
  await expect(apply({ ...start, edit: editOwner })).rejects.toThrow("no longer matches");
  expect(readFileSync(entry, "utf8")).toBe(scene);
});

test("a matching owner prop does not authorize edits to mixed text or a separate literal", async () => {
  const { inspect, apply, start, save, source, entry } = fixture();

  for (const body of ["Sec{suffix}", "Different", "Second"]) {
    const changed = title.replace(">{text}</h1>", ">" + body + "</h1>");
    writeFileSync(source, changed);
    save({ ...header, files: [{ path: "src/Title.tsx", sha256: sha(changed) }, header.files[1]!] });
    const { targets } = await inspect();
    expect(targets.map((target) => target.role)).toEqual(["layer"]);
    expect(targets[0]?.editable.includes("text")).toBe(body === "Second");
    await expect(apply({ ...start, edit: editOwner })).rejects.toThrow("no longer matches");
    expect(readFileSync(entry, "utf8")).toBe(scene);
  }
});

test("an untrusted index cannot leave the workspace or select a non-JSX file", async () => {
  const { dir, root, inspect, save } = fixture();
  writeFileSync(join(dir, "other.tsx"), title);
  writeFileSync(join(root, "other.txt"), title);
  save({ ...header, root: "../../project" });
  await expect(inspect()).rejects.toThrow("could not match");

  for (const path of [
    "../other.tsx",
    "src/../other.tsx",
    "other.txt",
    "/src/Title.tsx",
    "src\\Title.tsx",
    ".git/title.tsx",
  ]) {
    save({ ...header, files: [{ path, sha256: sha(title) }, header.files[1]!] });
    await expect(inspect()).rejects.toThrow("could not match");
  }
});

test.skipIf(process.platform === "win32")(
  "a symlink cannot replace an inspected source or its authorization files",
  async () => {
    const { inspect, apply, entry, source, layers, sources, output, root } = fixture();
    await inspect();

    for (const path of [output, sources, layers, source, entry, join(root, "src")]) {
      const saved = path + ".saved";
      renameSync(path, saved);
      symlinkSync(saved, path);
      await expect(apply()).rejects.toMatchObject({ code: "FILE_CHANGED" });
      unlinkSync(path);
      renameSync(saved, path);
      expect(readFileSync(source, "utf8")).toBe(title);
    }
  },
);

test("getting a render recipe needs only a matching preview and its header, including after a source disappears", async () => {
  const { root, source, layers, sources, inspect } = fixture();
  unlinkSync(source);
  unlinkSync(layers);
  writeFileSync(sources, JSON.stringify(header) + "\ninvalid row\n");
  const load = () => inspectRecipe(root, manifest, revision);
  const empty = { kind: "inspection", revision, rootIdentity: fileRoot(root), targets: [] } as const;
  expect(await load()).toEqual({ ...empty, recipe });
  await expect(inspectRecipe(root, manifest, "b".repeat(32))).rejects.toThrow("preview changed");
  unlinkSync(sources);
  expect(await load()).toEqual(empty);
  expect(await inspect()).toEqual(empty);
});
