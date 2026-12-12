import { realpathSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";
import { overlapPath } from "@canopy/domain/thread-overlap";
import { runProcess } from "@canopy/process-governor";
import { gitReadArgv, gitReadEnv, runGitScan } from "./read-policy.ts";

export interface Checkout {
  cwd: string;
  root: string;
  prefix: string;
  common: string;
  head: string;
  ref: string;
}

const COMMIT = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const LIMIT = 4000;
const SCAN_BYTES = 4 * 1024 * 1024;

function memo<T>(cache: Map<string, Promise<T>>, key: string, fetch: () => Promise<T>) {
  let value = cache.get(key);

  if (!value) {
    value = fetch();
    cache.set(key, value);
  }

  return value;
}

/** All caches belong to a single bounded read. No completed scan survives a refresh. */
export class OverlapGit {
  readonly #executable = Bun.which(process.platform === "win32" ? "git.exe" : "git");
  readonly #checkouts = new Map<string, Promise<Checkout>>();
  readonly #bases = new Map<string, Promise<string>>();
  readonly #local = new Map<string, Promise<Set<string>>>();
  readonly #committed = new Map<string, Promise<Set<string>>>();
  #bytes = 0;

  constructor(readonly signal: AbortSignal) {}

  async read(cwd: string, args: string[], scan = false) {
    if (!this.#executable) throw new Error("Git unavailable");
    this.signal.throwIfAborted();

    const maxBytes = Math.min(512 * 1024, SCAN_BYTES - this.#bytes);

    if (maxBytes <= 0) throw new Error("Git metadata limit exceeded");

    const input = {
      cwd,
      env: gitReadEnv(),
      argv: scan ? [this.#executable, ...args] : gitReadArgv(args, [], this.#executable),
      maxBytes,
      timeoutMs: 3500,
      signal: this.signal,
    };

    const result = await (scan ? runGitScan : runProcess)(input, {
      kind: "git",
      priority: "background",
      signal: this.signal,
    }).catch((error) => {
      // A killed subprocess has no partial output. Charge the whole allowance.
      this.#bytes += maxBytes;
      throw error;
    });

    this.#bytes += Buffer.byteLength(result.stdout) + Buffer.byteLength(result.stderr);

    if (args[0] === "merge-base" && result.code === 1) return "";

    if (result.code !== 0) throw new Error("Could not read Git metadata");

    return result.stdout;
  }

  checkout(cwd: string) {
    return memo(this.#checkouts, cwd, () => this.#inspect(cwd));
  }

  async #inspect(cwd: string): Promise<Checkout> {
    const output = await this.read(cwd, [
      "rev-parse",
      "--path-format=absolute",
      "--show-toplevel",
      "--git-common-dir",
      "--revs-only",
      "HEAD",
      "--symbolic-full-name",
      "HEAD",
    ]);

    const [top, gitDir, head = "", ref = "", extra] = output.replace(/\n$/, "").split("\n");

    if (
      !top ||
      !gitDir ||
      !isAbsolute(top) ||
      !isAbsolute(gitDir) ||
      extra !== undefined ||
      (head && !COMMIT.test(head))
    )
      throw new Error("Invalid checkout");

    const root = realpathSync(top);
    const subdir = relative(root, cwd).split(sep).join("/");

    if (subdir && !overlapPath(subdir)) throw new Error("Invalid checkout scope");

    return { cwd, root, common: realpathSync(gitDir), prefix: subdir ? subdir + "/" : "", head, ref };
  }

  async unchanged(previous: Checkout) {
    const current = await this.#inspect(previous.cwd);

    return (
      previous.common === current.common &&
      previous.root === current.root &&
      previous.head === current.head &&
      previous.ref === current.ref
    );
  }

  base(left: Checkout, right: Checkout) {
    if (!left.head || !right.head) return Promise.resolve("");

    if (left.head === right.head) return Promise.resolve(left.head);

    return memo(this.#bases, right.head, async () => {
      const result = await this.read(left.cwd, ["merge-base", "--all", left.head, right.head]);

      // Criss-cross histories may have several equally good bases. Do not select one arbitrarily.
      if (result && !COMMIT.test(result.trim())) throw new Error("Ambiguous merge base");

      return result.trim();
    });
  }

  local(tree: Checkout) {
    return memo(this.#local, tree.cwd, async () => {
      const status = await this.read(
        tree.cwd,
        [
          "status",
          "--porcelain=v1",
          "--no-renames",
          "-z",
          "--untracked-files=all",
          "--ignore-submodules=dirty",
          "--",
          ".",
        ],
        true,
      );

      return paths(status, tree, 3);
    });
  }

  async changes(tree: Checkout, base: string) {
    const local = await this.local(tree);

    if (base === tree.head) return local;

    const committed = await memo(this.#committed, JSON.stringify([tree.cwd, base]), async () => {
      const diff = await this.read(tree.cwd, [
        "diff",
        "--name-only",
        "-z",
        "--no-renames",
        "--no-relative",
        "--no-textconv",
        "--no-ext-diff",
        "--ignore-submodules=dirty",
        base,
        tree.head,
        "--",
        ".",
      ]);

      return paths(diff, tree, 0);
    });

    return new Set([...local, ...committed]);
  }
}

// --no-renames makes both old and new names visible as ordinary changes. Porcelain uses repo-relative paths.
function paths(output: string, tree: Checkout, skip: number) {
  const result = new Set<string>();

  for (const field of output.split("\0")) {
    if (!field) continue;
    const path = field.slice(skip);

    if (!overlapPath(path) || !path.startsWith(tree.prefix) || result.size >= LIMIT)
      throw new Error("Incomplete Git path list");
    result.add(path);
  }

  return result;
}
