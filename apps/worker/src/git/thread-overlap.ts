import { existsSync, realpathSync } from "node:fs";
import { join, normalize } from "node:path";
import { create, toBinary } from "@bufbuild/protobuf";
import {
  ThreadOverlapMatchSchema,
  ThreadOverlapSnapshotSchema,
  type CheckThreadOverlap,
  type ThreadOverlapTarget,
  type ThreadOverlapSnapshot,
} from "@canopy/contracts";
import {
  OVERLAP_BYTES,
  OVERLAP_DEADLINE_MS,
  OVERLAP_PATHS,
  OVERLAP_PEERS,
  overlapPath,
} from "@canopy/domain/thread-overlap";
import { canonicalCheckoutRoot } from "./checkout-paths.ts";
import { parseWorktrees } from "./discovery.ts";
import { OverlapGit, type Checkout } from "./thread-overlap-git.ts";

export function partialOverlap() {
  return create(ThreadOverlapSnapshotSchema, { incomplete: true });
}

interface Comparison {
  shared: boolean;
  paths: string[];
}

type SharedEdits = (checkout: Checkout, peer: ThreadOverlapTarget, paths: string[]) => Set<string> | undefined;

function record(
  result: ThreadOverlapSnapshot,
  peer: ThreadOverlapTarget,
  change: Comparison,
  edited: Set<string> | undefined,
) {
  const { shared, paths } = change;

  if (!shared && !paths.length) return;

  // Keep attributed files visible even when the shared status contains many other local changes.
  const truncated = paths.length > OVERLAP_PATHS;

  const shown =
    truncated && edited?.size
      ? [...edited, ...paths.filter((path) => !edited.has(path))].slice(0, OVERLAP_PATHS)
      : paths.slice(0, OVERLAP_PATHS);

  const match = create(ThreadOverlapMatchSchema, {
    threadId: peer.threadId,
    sharedDirectory: shared,
    paths: shown,
    bothEdited: shown.flatMap((name, index) => (edited?.has(name) ? [index] : [])),
    truncated,
  });

  result.matches.push(match);

  if (toBinary(ThreadOverlapSnapshotSchema, result).length > OVERLAP_BYTES) {
    result.matches.pop();
    result.incomplete = true;
  }
}

async function compare(git: OverlapGit, target: Checkout, peer: Checkout, result: ThreadOverlapSnapshot) {
  if (target.common !== peer.common) return;
  const shared = target.root === peer.root;

  if (shared && !target.prefix.startsWith(peer.prefix) && !peer.prefix.startsWith(target.prefix)) return;
  let paths: string[] = [];

  if (shared) {
    try {
      const narrow = target.prefix.length >= peer.prefix.length ? target : peer;
      paths = [...(await git.local(narrow))];
    } catch {
      // Directory membership remains a useful warning even if the status exceeded a limit.
      result.incomplete = true;
    }
  } else {
    const base = await git.base(target, peer);

    if (!base) {
      result.noCommonBase = true;

      return;
    }

    const ours = await git.changes(target, base);
    const theirs = await git.changes(peer, base);
    paths = [...ours].filter((path) => theirs.has(path));
  }

  return {
    shared,
    paths: paths
      .map((path) => path.slice(target.prefix.length))
      .filter(overlapPath)
      .sort(),
  };
}

/** Star-shaped query from the visible thread. Unrelated projects cost no status or history scans. */
export async function checkThreadOverlap(
  request: CheckThreadOverlap,
  disconnect: AbortSignal,
  sharedEdits: SharedEdits,
) {
  const ms = Math.min(OVERLAP_DEADLINE_MS, Number(request.expiresAtMs) - Date.now());

  if (ms <= 0 || !request.target) return partialOverlap();

  const signal = AbortSignal.any([disconnect, AbortSignal.timeout(ms)]);
  const git = new OverlapGit(signal);
  const result = create(ThreadOverlapSnapshotSchema);
  const cwd = realpathSync(request.target.cwd);

  if (!existsSync(join(canonicalCheckoutRoot(cwd), ".git"))) return result;
  const target = await git.checkout(cwd);
  const listed = await git.read(cwd, ["worktree", "list", "--porcelain", "-z"]);
  const roots = new Set(parseWorktrees(listed).map((tree) => normalize(tree.path)));
  roots.add(target.root);

  let count = 0;
  const inspected = new Map<string, Checkout>();
  const changes = new Map<ThreadOverlapTarget, Comparison>();
  const comparisons = new Map<string, ReturnType<typeof compare>>();

  for (const candidate of request.peers) {
    try {
      signal.throwIfAborted();
      const path = realpathSync(candidate.cwd);

      if (!roots.has(canonicalCheckoutRoot(path))) continue;

      if (++count > OVERLAP_PEERS) {
        result.incomplete = true;
        break;
      }

      const peer = await git.checkout(path);

      inspected.set(candidate.cwd, peer);

      if (!comparisons.has(path)) comparisons.set(path, compare(git, target, peer, result));
      const change = await comparisons.get(path);

      if (change) changes.set(candidate, change);
    } catch {
      result.incomplete = true;

      if (signal.aborted) break;
    }
  }

  // Recheck each distinct HEAD once after all scans. Never combine observations from different branches.
  for (const checkout of new Set(inspected.values()))
    if (checkout !== target && !(await git.unchanged(checkout))) return partialOverlap();

  if (!(await git.unchanged(target)) || realpathSync(request.target.cwd) !== cwd) return partialOverlap();

  for (const [alias, checkout] of inspected) if (realpathSync(alias) !== checkout.cwd) return partialOverlap();

  for (const [peer, change] of changes) {
    signal.throwIfAborted();
    record(result, peer, change, change.shared ? sharedEdits(target, peer, change.paths) : undefined);
  }

  return result;
}
