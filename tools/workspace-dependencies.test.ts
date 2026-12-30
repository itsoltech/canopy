import { expect, test } from "bun:test";
import { dirname, resolve } from "node:path";
import { listOf, objectOf, parseObject, str } from "@canopy/domain/json";

const root = resolve(import.meta.dir, "..");

/** Client-only packages and the workspaces allowed to reach them, directly or through other workspaces. */
const clientOnly = new Map([
  ["@canopy/ui", new Set(["@canopy/web", "@canopy/mobile", "@canopy/desktop", "@canopy/stream-deck"])],
  ["@canopy/client-state", new Set(["@canopy/web", "@canopy/mobile", "@canopy/desktop"])],
]);

/** Cross-cutting tests may import any app or package, so they only take part as links in the graph. */
const checked = (path: string) => path.startsWith("apps/") || path.startsWith("packages/");

async function workspaceGraph() {
  const workspaces = new Map<string, { path: string; deps: string[] }>();

  const patterns = listOf(parseObject(await Bun.file(resolve(root, "package.json")).text())["workspaces"]).flatMap(
    (pattern) => str(pattern) || [],
  );

  expect(patterns).toContain("tests/*");

  const manifests = await Promise.all(
    patterns.map((pattern) => Array.fromAsync(new Bun.Glob(`${pattern}/package.json`).scan({ cwd: root }))),
  );

  for (const manifest of manifests.flat()) {
    const json = parseObject(await Bun.file(resolve(root, manifest)).text());
    const name = str(json["name"]);

    if (!name) throw new Error(`Missing package name in ${manifest}`);

    const deps = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"].flatMap((field) =>
      Object.keys(objectOf(json[field])),
    );

    workspaces.set(name, { path: dirname(manifest), deps });
  }

  return workspaces;
}

test("only UI clients depend on client-only packages, directly or through other workspaces", async () => {
  const workspaces = await workspaceGraph();

  expect(workspaces.get("@canopy/ui")?.path).toBe("packages/ui");
  expect(workspaces.get("@canopy/client-state")?.path).toBe("packages/client-state");

  function reaches(target: string, name: string, seen = new Set<string>()): boolean {
    if (name === target) return true;

    if (seen.has(name)) return false;
    seen.add(name);

    return (workspaces.get(name)?.deps ?? []).some((dep) => workspaces.has(dep) && reaches(target, dep, seen));
  }

  for (const [target, clients] of clientOnly) {
    const violations = [...workspaces].flatMap(([name, { path }]) =>
      checked(path) && name !== target && !clients.has(name) && reaches(target, name) ? [path] : [],
    );

    expect(violations, `${target} is client-only (docs/architecture.md#zasady-zależności)`).toEqual([]);
    expect(reaches(target, "@canopy/web")).toBe(true);
  }
});
