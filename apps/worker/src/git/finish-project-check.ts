import { realpathSync } from "node:fs";
import { dirname } from "node:path";
import { create } from "@bufbuild/protobuf";
import { FinishProjectCheck, GitPrContextSchema, type ReadGitPrContext } from "@canopy/contracts";
import { isJsonObject, parseJson } from "@canopy/domain/json";
import { runProcess, withProcessPriority } from "@canopy/process-governor";

const fullOid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;

/** Only committed objects are read. Nothing from a repository is executed and no command output is returned. */
export function finishProjectCheck(request: ReadGitPrContext) {
  return withProcessPriority("background", async () => {
    const result = create(GitPrContextSchema);
    const oid = request.expectedHead;

    if (!request.fresh || !fullOid.test(oid) || request.ancestorOids.length) return result;
    const signal = AbortSignal.timeout(2_000);
    const cwd = realpathSync(request.repoPath);

    const git = (...args: string[]) =>
      runProcess(
        {
          argv: [
            "git",
            "--no-pager",
            "--no-replace-objects",
            "-c",
            "protocol.allow=never",
            "-c",
            "core.fsmonitor=false",
            ...args,
          ],
          cwd,
          env: {
            PATH: process.env["PATH"],
            SystemRoot: process.env["SystemRoot"],
            GIT_CEILING_DIRECTORIES: dirname(cwd),
            GIT_CONFIG_NOSYSTEM: "1",
            GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
            GIT_ALLOW_PROTOCOL: "",
            GIT_NO_LAZY_FETCH: "1",
            GIT_OPTIONAL_LOCKS: "0",
            GIT_TERMINAL_PROMPT: "0",
          },
          maxBytes: 128 * 1024,
          timeoutMs: 2_000,
          signal,
        },
        { kind: "git" },
      );

    const readHead = async () => {
      const output = await git("rev-parse", "--verify", "HEAD^{commit}");

      return output.code === 0 ? output.stdout.trim() : "";
    };

    const head = await readHead();

    if (!fullOid.test(head)) return result;

    if (request.finishCheck === FinishProjectCheck.COMPARE_HEAD) {
      result.headOid = head;
      result.finishCheckPassed = head === oid;

      return result;
    }

    if (head !== oid) return result;
    let passed: boolean;

    if (request.finishCheck === FinishProjectCheck.DIFF_CHECK) {
      // Only a single, locally available parent has an unambiguous diff. Refuse shallow/initial/merge commits.
      const parents = await git("rev-list", "--parents", "--max-count=1", oid);
      const [commit, parent, extra] = parents.stdout.trim().split(" ");

      if (parents.code !== 0 || commit !== oid || !parent || !fullOid.test(parent) || extra) return result;

      const diff = await git(
        "--attr-source=" + oid,
        "diff-tree",
        "--check",
        "--no-commit-id",
        "-r",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        "--ignore-submodules=all",
        parent,
        oid,
        "--",
      );

      if (diff.code !== 0 && diff.code !== 2) return result;
      passed = diff.code === 0;
    } else if (request.finishCheck === FinishProjectCheck.PACKAGE_JSON) {
      const object = oid + ":package.json";
      const size = await git("cat-file", "-s", object);

      if (size.code !== 0 || !/^\d+$/u.test(size.stdout.trim()) || Number(size.stdout) > 128 * 1024) return result;
      const file = await git("cat-file", "blob", object);

      if (file.code !== 0) return result;
      passed = isJsonObject(parseJson(file.stdout));
    } else return result;

    if ((await readHead()) !== oid) return result;
    result.headOid = oid;
    result.finishCheckPassed = passed;

    return result;
  });
}
