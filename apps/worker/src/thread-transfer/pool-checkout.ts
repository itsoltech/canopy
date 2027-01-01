import { createHash } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ThreadTransferInspect } from "@canopy/contracts";
import { copyGenerated, copySecret } from "@canopy/domain/workspace-copy";
import { freshGit, git, withLocalGitPolicy } from "../git/git.ts";
import { checkoutFingerprint, inspectCheckout, plainPath } from "./checkout.ts";
import { transferError } from "./errors.ts";

const unsupported = () => transferError("This checkout needs manual review before removing its worker.");

async function listing(root: string, args: string[]) {
  const result = await git(root, args);

  if (!result.ok || result.stderr || result.stdout.includes("\ufffd")) throw unsupported();

  return result.stdout.split("\0").filter(Boolean);
}

/** Manual moves allow omissions. Automatic cleanup also needs proof for the index, new files and ignored paths. */
async function digest(root: string) {
  const ignored = await listing(root, ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"]);

  if (ignored.some((path) => !copyGenerated(path.endsWith("/") ? path : dirname(path)))) throw unsupported();

  const index = await listing(root, ["ls-files", "--stage", "-v", "-z"]);

  // Refuse unmerged, assume-unchanged, skip-worktree and submodule entries.
  if (index.some((entry) => !/^H (?:100644|100755|120000) [0-9a-f]{40,64} 0\t/.test(entry))) throw unsupported();

  // The pool snapshot is the main checkout. A linked destination worktree shares the owner's unrelated refs.
  if ((await lstat(join(root, ".git"))).isDirectory()) {
    const [refs] = await listing(root, ["for-each-ref", "--format=%(refname)"]);

    if (refs?.split("\n").some((ref) => ref && !/^refs\/(heads|remotes|tags)\//.test(ref))) throw unsupported();
  }

  const hash = createHash("sha256").update(JSON.stringify(index));
  const untracked = await listing(root, ["ls-files", "--others", "--exclude-standard", "-z"]);

  for (const path of untracked) {
    if (copySecret(path)) throw unsupported();
    const info = await lstat(await plainPath(root, path));

    if (!info.isFile()) throw unsupported();
    hash.update(JSON.stringify([path, info.mode & 0o111]));
  }

  return hash.update(await checkoutFingerprint(root, [])).digest("hex");
}

export function inspectTransferCheckout({ cwd, verifyPoolCheckout }: ThreadTransferInspect) {
  if (!verifyPoolCheckout) return inspectCheckout(cwd);

  return freshGit(() =>
    withLocalGitPolicy(async () => {
      const root = await realpath(cwd);
      const summary = await inspectCheckout(root);

      if (summary.blocked || summary.localFiles.length) throw unsupported();

      return { ...summary, checkoutSha256: await digest(root) };
    }),
  );
}
