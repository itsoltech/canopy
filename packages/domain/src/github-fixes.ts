import type { github } from "@canopy/contracts";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { diffAnchors } from "./diff-anchors.ts";
import { parseObject, str } from "./json.ts";

export interface FixHunk {
  key: string;
  label: string;
  patch: string;
  overlaps: boolean;
  anchor: string;
}

export interface FixDecision {
  state: "linked" | "confirmed" | "dismissed";
  sha: string;
  base: string;
  head: string;
  finding: string;
  file: string;
  hunk: string;
}

export const fixHash = (text: string) => bytesToHex(sha256(new TextEncoder().encode(text)));

export function findingRevision(thread: github.PullRequestReviewThread) {
  const root = thread.comments[0];

  return fixHash(
    JSON.stringify([
      root?.id,
      root?.body,
      thread.sha,
      thread.path,
      thread.originalStartLine,
      thread.originalLine,
      thread.side,
    ]),
  );
}

/** A local reference is never a source of code, paths, URLs or permissions. */
export function readFix(raw: string | null): FixDecision | undefined {
  if (!raw || raw.length > 1024) return;
  const item = parseObject(raw);
  const state = item["state"];

  if (state !== "linked" && state !== "confirmed" && state !== "dismissed") return;
  const sha = str(item["sha"]);
  const base = str(item["base"]);
  const head = str(item["head"]);
  const finding = str(item["finding"]);
  const file = str(item["file"]);
  const hunk = str(item["hunk"]);

  if (![sha, base, head].every((id) => /^[0-9a-f]{40}$/.test(id))) return;

  if (![finding, file, hunk].every((id) => /^[0-9a-f]{64}$/.test(id))) return;

  return { state, sha, base, head, finding, file, hunk };
}

/** Keep GitHub's full hunk, including its coordinates, distinct even for repeated edits in the same file. */
export function fixHunks(patch: string, thread: github.PullRequestReviewThread): FixHunk[] {
  const lines = patch.replace(/\n$/, "").split("\n");
  const anchors = diffAnchors(patch);
  const result: FixHunk[] = [];
  let start = 0;
  const end = thread.line || thread.originalLine;
  const first = thread.startLine || thread.originalStartLine || end;

  while (start < anchors.length) {
    const group = anchors[start]!.hunk;
    let stop = start + 1;

    while (anchors[stop]?.hunk === group) stop++;

    if (group) {
      const selected = anchors.slice(start, stop);
      const changes = selected.filter((a) => Boolean(a.left) !== Boolean(a.right));
      const added = changes.filter((a) => a.right);
      const positions = (added.length ? added : changes).map((a) => a.right || a.left);

      if (positions.length) {
        const a = positions[0]!;
        const b = positions.at(-1)!;
        const text = lines.slice(start, stop).join("\n");
        const side = added.length ? "new" : "old";
        result.push({
          key: fixHash(text),
          anchor: (added.length ? "R" : "L") + a,
          label: a === b ? `Line ${a} (${side})` : `Lines ${a}–${b} (${side})`,
          patch: text,
          overlaps: first > 0 && changes.some((p) => (p.left || p.right) >= first && (p.left || p.right) <= end),
        });
      }
    }

    start = stop;
  }

  return result;
}

export function fixSummary(
  commits: readonly github.PullRequestCommit[],
  partial: boolean,
  saved: FixDecision | undefined,
  thread: github.PullRequestReviewThread,
  head: string,
  base: string,
) {
  const linked = saved && saved.state !== "dismissed" ? saved : undefined;
  // Dismissing a proposal hides it and older alternatives, even after an unrelated push.
  const dismissed = saved?.state === "dismissed" ? commits.findIndex((c) => c.sha === saved.sha) : -1;

  const hint = commits.find(
    (c, i) => (dismissed < 0 || i < dismissed) && c.findingIds.includes(thread.id) && c.sha !== saved?.sha,
  );

  const chosen = linked ? commits.find((c) => c.sha === linked.sha) : hint;

  if (linked && !chosen)
    return { label: partial ? "Fix outside loaded commits" : "Fix no longer in PR", sha: linked.sha, hint };

  if (!chosen) return { label: partial ? "No fix in loaded commits" : "No fix linked", sha: "", hint };

  if (linked) {
    const changed = linked.head !== head || linked.base !== base || linked.finding !== findingRevision(thread);

    const label = changed
      ? "Review fix again"
      : linked.state === "confirmed"
        ? "Fix confirmed locally"
        : "Linked change";

    return { label, sha: linked.sha, hint, chosen, changed, confirmed: !changed && linked.state === "confirmed" };
  }

  return { label: chosen.sha === head ? "Proposed fix" : "Earlier proposed fix", sha: chosen.sha, hint, chosen };
}
