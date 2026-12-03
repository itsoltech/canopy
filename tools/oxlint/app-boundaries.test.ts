import { expect, test } from "bun:test";
import { copyFile, mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("oxlint rejects cross-app imports, re-exports and asset requires in application source", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "canopy-app-boundaries-"));
  const root = resolve(import.meta.dir, "../..");

  try {
    await copyFile(join(root, "oxlint.config.ts"), join(cwd, "oxlint.config.ts"));

    const plugins = join(cwd, "tools/oxlint");
    await mkdir(plugins, { recursive: true });

    for (const name of ["canopy.ts", "app-boundaries.ts", "gateway.ts"])
      await copyFile(join(import.meta.dir, name), join(plugins, name));
    await symlink(join(import.meta.dir, "anti-slop"), join(plugins, "anti-slop"), "junction");
    await symlink(join(root, "node_modules"), join(cwd, "node_modules"), "junction");

    for (const app of ["desktop", "worker", "mobile", "push-relay", "web", "gateway"]) {
      const directory = join(cwd, "apps", app);
      await mkdir(directory, { recursive: true });
      const name = app === "gateway" ? "@example/api" : `@canopy/${app}`;
      await writeFile(join(directory, "package.json"), JSON.stringify({ name }));
    }

    await mkdir(join(cwd, "apps/desktop/src"), { recursive: true });
    await mkdir(join(cwd, "apps/desktop/test"), { recursive: true });

    const good = [
      'import "./web/example.ts";',
      'import "@canopy/transport/web/probe";',
      'import "@canopy/desktop";',
      'import "@canopy/gateway";',
      'import "../../../packages/transport/src/client.ts";',
    ];

    const bad = [
      'import "../../gateway/src/main.ts";',
      'export * from "../../worker/src/main.ts";',
      'export { example } from "@canopy/mobile/example";',
      'import type { Example } from "@canopy/push-relay";',
      "void import(`../../web/src/main.ts`);",
      'require("../../mobile/assets/example.png");',
      'require.resolve("@canopy/worker/runtime");',
      'type Config = import("@canopy/worker/config").Config;',
      'import other = require("@example/api/tools");',
    ];

    await writeFile(join(cwd, "apps/desktop/src/example.ts"), [...good, ...bad].join("\n"));
    await writeFile(join(cwd, "apps/desktop/test/example.ts"), bad.join("\n"));
    await writeFile(join(cwd, "apps/desktop/src/Example.svelte"), '<script lang="ts">import "@canopy/web";</script>');
    const args = [join(root, "node_modules/oxlint/bin/oxlint"), "-f", "unix", "apps"];
    const result = Bun.spawnSync(["node", ...args], { cwd });
    const output = result.stdout.toString();
    expect(result.exitCode, result.stderr.toString()).toBe(1);
    const errors = output.split("\n").filter((line) => line.includes("canopy(no-cross-app-imports)"));
    expect(errors.length, output).toBe(bad.length + 1);

    for (let i = 0; i < bad.length; i++)
      expect(errors.some((line) => line.includes(`example.ts:${good.length + i + 1}:`))).toBe(true);
    expect(errors.some((line) => line.includes("Example.svelte:1:"))).toBe(true);
    expect(errors.every((line) => !line.includes("/test/"))).toBe(true);
  } finally {
    await rm(cwd, { force: true, recursive: true });
  }
});
