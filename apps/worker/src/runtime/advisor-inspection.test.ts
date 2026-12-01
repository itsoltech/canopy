import { create } from "@bufbuild/protobuf";
import {
  PermissionMode,
  ui,
  Provider,
  SandboxProfileBindingSchema,
  ThreadSpecSchema,
  ToolCallSchema,
} from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  linkSync,
  mkdirSync,
  realpathSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { AdvisorReadReceipts } from "./advisor-read-receipts.ts";
import { createAdvisorInspection } from "./advisor-inspection.ts";

const temp = tempDirs();
const none = "No workspace evidence available for this request.";

const ask = (inspect: { read?: string; startLine?: number; glob?: string; search?: string }) =>
  JSON.stringify({ inspect });

function fixture() {
  const parent = realpathSync.native(temp("canopy-advisor-inspect-"));
  const cwd = join(parent, "checkout");
  mkdirSync(cwd);
  execFileSync("git", ["init", "--quiet", cwd]);
  const spec = create(ThreadSpecSchema, { cwd, provider: Provider.CODEX, permissionMode: PermissionMode.READ_ONLY });

  const redact = (text: string) =>
    text.replaceAll("fixture-private\ncontinued", "[REDACTED]").replaceAll("fixture-private", "[REDACTED]");

  return { parent, cwd, spec, create: (guard = () => true) => createAdvisorInspection(spec, cwd, guard, redact) };
}

test("advisor reads current source and searches only readable, nonignored worktree files", async () => {
  const f = fixture();
  const source = join(f.cwd, "main.ts");
  writeFileSync(source, "before editing");
  writeFileSync(join(f.cwd, "forced.ts"), "not shared");
  execFileSync("git", ["-C", f.cwd, "add", "main.ts", "forced.ts"]);
  writeFileSync(join(f.cwd, ".gitignore"), "local.ts\nforced.ts\n");
  writeFileSync(join(f.cwd, "local.ts"), "not shared");
  writeFileSync(join(f.cwd, ".env.ts"), "not shared");
  writeFileSync(join(f.cwd, "secrets.ts"), "not shared");
  writeFileSync(join(f.cwd, "private.key"), "not shared");
  writeFileSync(join(f.cwd, "large.ts"), "x".repeat(200 * 1024));
  writeFileSync(join(f.cwd, "added.ts"), "export const newItem = 1;");
  writeFileSync(join(f.cwd, "leak.ts"), `export default "ghp_${"b".repeat(39)}"`);
  writeFileSync(join(f.cwd, "multi.ts"), "fixture-private\ncontinued");
  writeFileSync(source, "edited\nfixture-private\nexport const current = true;\n" + "// line of code\n".repeat(1000));
  const inspection = f.create();
  expect(inspection.prompt).toContain('"inspect"');
  expect(await inspection.inspect('{"severity":"none"}')).toBeUndefined();
  expect(await inspection.inspect(ask({ read: "main.ts" }))).toContain("edited\nmain.ts:2 [REDACTED]");
  expect(await inspection.inspect(ask({ read: "main.ts", startLine: 3 }))).toContain("main.ts:3 export const");
  expect(await inspection.inspect(ask({ search: "fixture-private" }))).toBe(none);
  expect(await inspection.inspect(ask({ read: "multi.ts", startLine: 2 }))).toBe(none);
  expect(await inspection.inspect(ask({ read: "leak.ts" }))).toBe(none);
  expect(await inspection.inspect(ask({ search: "export", glob: "*.ts" }))).toContain(
    "added.ts:1 export const newItem",
  );
  expect((await inspection.inspect(ask({ glob: "**/*.ts" })))?.split("\n").sort()).toEqual(["added.ts", "main.ts"]);

  for (const read of ["forced.ts", "local.ts", ".env.ts", "secrets.ts", "large.ts", "private.key", "../main.ts"]) {
    expect(await inspection.inspect(ask({ read }))).toBe(none);
  }
});

test.skipIf(process.platform === "win32")(
  "advisor refuses linked files and directories, FIFOs and repository executables",
  async () => {
    const f = fixture();
    const outside = join(f.parent, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "never.ts"), "outside checkout");
    symlinkSync(outside, join(f.cwd, "src"));
    symlinkSync(join(outside, "never.ts"), join(f.cwd, "symlink.ts"));
    linkSync(join(outside, "never.ts"), join(f.cwd, "alias.ts"));
    writeFileSync(join(f.cwd, "fifo.ts"), "previously a regular file");
    execFileSync("git", ["-C", f.cwd, "add", "fifo.ts"]);
    unlinkSync(join(f.cwd, "fifo.ts"));
    execFileSync("mkfifo", [join(f.cwd, "fifo.ts")]);
    writeFileSync(join(f.cwd, "unreadable.ts"), "must remain private", { mode: 0 });
    writeFileSync(join(f.cwd, "main.ts"), "export const checked = true;");
    const hook = join(f.cwd, "monitor");
    writeFileSync(hook, '#!/bin/sh\ntouch "$PWD/executed"\n', { mode: 0o755 });
    execFileSync("git", ["-C", f.cwd, "config", "core.fsmonitor", hook]);
    const inspection = f.create();
    expect(await inspection.inspect(ask({ glob: "**/*.ts" }))).toBe("main.ts");

    for (const read of ["fifo.ts", "src/never.ts", "symlink.ts", "alias.ts", "unreadable.ts"]) {
      expect(await inspection.inspect(ask({ read }))).toBe(none);
    }

    expect(existsSync(join(f.cwd, "executed"))).toBe(false);
  },
);

test("advisor fences role policies, sandbox profiles, revoked turns and reassigned directories", async () => {
  const f = fixture();
  writeFileSync(join(f.cwd, "main.ts"), "before reassignment");
  const read = ask({ read: "main.ts" });
  const inspector = f.create();
  const replaced = f.create();
  let active = true;
  const fenced = f.create(() => active);
  const pending = fenced.inspect(read);
  active = false;
  expect(await pending).toBe(none);
  f.spec.agentToolPolicy = create(ui.ProjectAgentToolPolicySchema, { disallowedTools: ["Read"] });
  expect(f.create().prompt).toBe("");
  expect(await inspector.inspect(read)).toBe(none);
  delete f.spec.agentToolPolicy;
  f.spec.sandboxProfile = create(SandboxProfileBindingSchema, { digest: "isolated" });
  expect(f.create().prompt).toBe("");
  expect(await inspector.inspect(read)).toBe(none);
  delete f.spec.sandboxProfile;
  renameSync(f.cwd, join(f.parent, "previous"));
  mkdirSync(f.cwd);
  execFileSync("git", ["init", "--quiet", f.cwd]);
  writeFileSync(join(f.cwd, "main.ts"), "after reassignment");
  expect(await replaced.inspect(read)).toBe(none);
});

test("native read authority gates file names and matching excerpts, including revocation during a read", async () => {
  const f = fixture();
  writeFileSync(join(f.cwd, "one.ts"), "export const visible = 1;");
  writeFileSync(join(f.cwd, "two.ts"), "export const hidden = 1;");
  const calls: string[] = [];
  let active = true;
  let revoke = false;
  let replace = false;

  const inspector = createAdvisorInspection(
    f.spec,
    f.cwd,
    () => active,
    (text) => text,
    {
      hasPath: (path) => path === "one.ts",
      matches(path, text) {
        calls.push(path);

        if (revoke) active = false;

        if (replace) writeFileSync(join(f.cwd, path), "changed during verification");

        return text === "export const visible = 1;";
      },
    },
  );

  expect(await inspector.inspect(ask({ read: "two.ts" }))).toBe(none);
  expect(calls).toEqual([]);
  expect(await inspector.inspect(ask({ glob: "*.ts" }))).toBe("one.ts");
  expect(await inspector.inspect(ask({ search: "export" }))).toBe("one.ts:1 export const visible = 1;");
  writeFileSync(join(f.cwd, "one.ts"), "differs from approved bytes");
  expect(await inspector.inspect(ask({ glob: "*.ts" }))).toBe(none);
  writeFileSync(join(f.cwd, "one.ts"), "export const visible = 1;");
  replace = true;
  expect(await inspector.inspect(ask({ read: "one.ts" }))).toBe(none);
  replace = false;
  writeFileSync(join(f.cwd, "one.ts"), "export const visible = 1;");
  revoke = true;
  expect(await inspector.inspect(ask({ read: "one.ts" }))).toBe(none);
});

test("fallback inspection lists and reads only complete, current contents from this turn’s native Read results", async () => {
  const { cwd, spec } = fixture();
  spec.provider = Provider.CLAUDE;
  const receipts = new AdvisorReadReceipts();

  const inspector = createAdvisorInspection(
    spec,
    cwd,
    () => true,
    (text) => text,
    receipts,
  );

  const original = "const enabled = true;\nexport { enabled };\n";

  for (const name of ["numbered", "plain", "partial", "redacted", "connector", "failed", "unseen"]) {
    writeFileSync(join(cwd, name + ".ts"), original);
  }

  function record(name: string, output: string, server = "", completed = true) {
    const tool = create(ToolCallSchema, {
      name: "Read",
      server,
      inputJson: JSON.stringify({ file_path: join(cwd, name + ".ts") }),
      output,
    });

    receipts.record(tool, cwd, completed);
  }

  record("numbered", "     1→const enabled = true;\n     2→export { enabled };");
  record("plain", original);
  record("partial", "1\tconst enabled = true;");
  record("redacted", "1\t[REDACTED]\n2\texport { enabled };");
  record("connector", original, "external");
  record("failed", original, "", false);

  expect((await inspector.inspect(ask({ glob: "*.ts" })))?.split("\n").sort()).toEqual(["numbered.ts", "plain.ts"]);
  expect(await inspector.inspect(ask({ read: "numbered.ts", startLine: 2 }))).toContain(
    "numbered.ts:2 export { enabled };",
  );
  writeFileSync(join(cwd, "numbered.ts"), original + "newly added text");
  record("plain", "", "", false);
  expect(await inspector.inspect(ask({ search: "enabled" }))).toBe(none);
  expect(await inspector.inspect(ask({ glob: "*.ts" }))).toBe(none);
});
