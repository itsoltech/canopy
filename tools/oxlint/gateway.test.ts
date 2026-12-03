import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tempDir } from "@canopy/testing";

test("gateway core rejects direct database runs while action context, bootstrap and tests may use them", () => {
  const root = resolve(import.meta.dir, "../..");
  const cwd = tempDir("canopy-gateway-lint-");
  copyFileSync(join(root, "oxlint.config.ts"), join(cwd, "oxlint.config.ts"));

  for (const dir of ["tools", "node_modules"]) symlinkSync(join(root, dir), join(cwd, dir), "junction");
  const src = "apps/gateway/src";
  mkdirSync(join(cwd, src, "core"), { recursive: true });

  const direct = [
    ...["runPromise", "runPromiseExit", "runFork", "runCallback", "runSync", "runSyncExit"].map(
      (method) => `runtime.${method}(work);`,
    ),
    "options.runtime?.runPromise(work);",
    "this['runtime']['runPromise'](work);",
  ];

  for (const file of ["gateway.ts", "core/action-context.ts", "core/worker.test.ts", "core/worker.ts"]) {
    writeFileSync(join(cwd, src, file), [...direct, "actions.run(work);", "runDatabase(runtime, work);"].join("\n\n"));
  }

  const result = Bun.spawnSync(["node", join(root, "node_modules/oxlint/bin/oxlint"), "--format", "json", src], {
    cwd,
  });

  expect(result.exitCode).toBe(1);
  const output = JSON.parse(result.stdout.toString());
  expect(output.number_of_files).toBe(4);
  expect(
    output.diagnostics.map((item: { code: string; filename: string; labels: { span: { line: number } }[] }) => [
      item.code,
      item.filename.replaceAll("\\", "/"),
      item.labels[0]!.span.line,
    ]),
  ).toEqual(direct.map((_, i) => ["canopy(no-raw-runtime)", src + "/core/worker.ts", i * 2 + 1]));
});
