import { copyFile, mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");

const plugins = [
  "canopy.ts",
  "app-boundaries.ts",
  "gateway.ts",
  "import-sources.ts",
  "no-focused-bun-tests.ts",
  "ui-boundaries.ts",
];

/**
 * Lints `targets` in a throwaway repository with the real config and Canopy plugins. `files` maps relative paths to
 * contents and must include the `apps/*\/package.json`, `packages/ui/package.json` and
 * `packages/client-state/package.json` manifests the plugins read.
 */
export async function lintFixture(files: Readonly<Record<string, string>>, targets: readonly string[]) {
  const cwd = await mkdtemp(join(tmpdir(), "canopy-lint-fixture-"));

  try {
    await copyFile(join(root, "oxlint.config.ts"), join(cwd, "oxlint.config.ts"));
    const directory = join(cwd, "tools/oxlint");
    await mkdir(directory, { recursive: true });

    for (const name of plugins) await copyFile(join(import.meta.dir, name), join(directory, name));

    await symlink(join(import.meta.dir, "anti-slop"), join(directory, "anti-slop"), "junction");
    await symlink(join(root, "node_modules"), join(cwd, "node_modules"), "junction");

    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(cwd, path)), { recursive: true });
      await writeFile(join(cwd, path), text);
    }

    const args = [join(root, "node_modules/oxlint/bin/oxlint"), "-f", "unix", ...targets];
    const result = Bun.spawnSync(["node", ...args], { cwd });

    return { exitCode: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
  } finally {
    await rm(cwd, { force: true, recursive: true });
  }
}
