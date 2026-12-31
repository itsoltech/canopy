import { expect, test } from "bun:test";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tempDirs } from "./temp.ts";

const directory = tempDirs();
const repoRoot = resolve(import.meta.dir, "../../..");
const script = resolve(import.meta.dir, "check-temp.ts");

async function runCheckTemp(testFile: string, outerTmp: string) {
  const child = Bun.spawn([process.execPath, script, testFile], {
    cwd: repoRoot,
    env: { ...process.env, TMPDIR: outerTmp },
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);

  return { stdout, stderr, exitCode };
}

test("check-temp fails when a test leaks a canopy-* temp entry and still removes the private TMPDIR", async () => {
  const root = directory("canopy-tmpcheck-leak-");
  const outerTmp = join(root, "tmp");
  const fixture = join(root, "leaks.test.ts");
  mkdirSync(outerTmp);
  writeFileSync(
    fixture,
    `import { test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
test("leaks", () => {
  mkdirSync(join(process.env["TMPDIR"]!, "canopy-leaked-fixture"));
});
`,
  );

  const result = await runCheckTemp(fixture, outerTmp);
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain("canopy-leaked-fixture");
  expect(readdirSync(outerTmp)).toEqual([]);
});

test("check-temp passes when canopy-* temp entries are cleaned up and ignores unrelated runtime files", async () => {
  const root = directory("canopy-tmpcheck-clean-");
  const outerTmp = join(root, "tmp");
  const fixture = join(root, "clean.test.ts");
  mkdirSync(outerTmp);
  writeFileSync(
    fixture,
    `import { test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
test("cleans up", () => {
  const owned = join(process.env["TMPDIR"]!, "canopy-owned-fixture");
  mkdirSync(owned);
  rmSync(owned, { recursive: true, force: true });
  writeFileSync(join(process.env["TMPDIR"]!, "runtime-cache.tmp"), "ok");
});
`,
  );

  const result = await runCheckTemp(fixture, outerTmp);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toContain("nothing left in the temp dir");
  expect(result.stderr).toContain("runtime-cache.tmp");
  expect(readdirSync(outerTmp)).toEqual([]);
});
