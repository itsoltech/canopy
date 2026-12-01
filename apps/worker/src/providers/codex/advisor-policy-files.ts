import type { v2 } from "@canopy/codex-protocol";
import { statSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

function stamp(path: string) {
  const info = statSync(path, { throwIfNoEntry: false, bigint: true });

  return info ? [info.dev, info.ino, info.ctimeNs].join("/") : "";
}

/** The app-server reports the files that supplied its effective config. Retire the grant if those sources change. */
export function advisorPolicyFiles(layers: v2.ConfigLayer[] | null, cwd: string) {
  if (!layers?.length) return;
  const files = new Set<string>();
  const homes = new Set<string>();

  for (const { name, disabledReason } of layers) {
    if (disabledReason) continue;

    if (name.type === "sessionFlags") continue;

    if (name.type === "project") {
      if (!isAbsolute(name.dotCodexFolder)) return;
      homes.add(name.dotCodexFolder);
      files.add(join(name.dotCodexFolder, "config.toml"));
    } else if (name.type === "packagedDefaults" || name.type === "system" || name.type === "user") {
      if (!isAbsolute(name.file)) return;
      homes.add(dirname(name.file));
      files.add(name.file);

      if (name.type === "system") files.add(join(dirname(name.file), "requirements.toml"));
    } else return;
  }

  if (!files.size) return;

  // A new project layer can appear after admission, including in an ancestor of a nested workspace.
  for (let parent = cwd; ; parent = dirname(parent)) {
    const home = join(parent, ".codex");
    homes.add(home);
    files.add(join(home, "config.toml"));

    if (stamp(join(parent, ".git")) || dirname(parent) === parent) break;
  }

  for (const home of homes) {
    // Exec-policy rules or hook programs can impose path-specific approval. No equivalent host-side evaluator exists.
    for (const name of ["rules", "hooks", "hooks.json"]) {
      const file = join(home, name);

      if (stamp(file)) return;
      files.add(file);
    }
  }

  const stamps = [...files].map((path) => ({ path, value: stamp(path) }));

  return () => {
    try {
      return stamps.every(({ path, value }) => stamp(path) === value);
    } catch {
      return false;
    }
  };
}
