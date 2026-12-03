import { expect, test } from "bun:test";
import { dirname, resolve } from "node:path";
import { listOf, objectOf, parseObject, str } from "@canopy/domain/json";

const root = resolve(import.meta.dir, "..");

/** Renderers and the desktop shell may use the UI kit; nothing else may reach it, even through another workspace. */
const uiClients = new Set(["@canopy/ui", "@canopy/web", "@canopy/mobile", "@canopy/desktop"]);

/** Cross-cutting tests may import any app or package, so they only take part as links in the graph. */
const checked = (path: string) => path.startsWith("apps/") || path.startsWith("packages/");

test("only UI clients depend on @canopy/ui, directly or through other workspaces", async () => {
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

  expect(workspaces.get("@canopy/ui")?.path).toBe("packages/ui");

  function reachesUi(name: string, seen = new Set<string>()): boolean {
    if (name === "@canopy/ui") return true;

    if (seen.has(name)) return false;
    seen.add(name);

    return (workspaces.get(name)?.deps ?? []).some((dep) => workspaces.has(dep) && reachesUi(dep, seen));
  }

  const violations = [...workspaces].flatMap(([name, { path }]) =>
    checked(path) && !uiClients.has(name) && reachesUi(name) ? [path] : [],
  );

  expect(violations, "Move pure design data to @canopy/domain/design (docs/architecture.md)").toEqual([]);
  expect(reachesUi("@canopy/web")).toBe(true);
});
