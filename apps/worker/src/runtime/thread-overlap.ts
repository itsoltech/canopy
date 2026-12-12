import { createHash } from "node:crypto";
import { resolve } from "node:path";
import {
  ItemStatus,
  type CheckThreadOverlap,
  type ThreadEvent,
  type ThreadOverlapSnapshot,
  type ThreadOverlapTarget,
} from "@canopy/contracts";
import { OVERLAP_CANDIDATES } from "@canopy/domain/thread-overlap";
import { isWithin } from "../git/worktrees.ts";
import type { GitHead } from "../git/heads.ts";
import type { Checkout } from "../git/thread-overlap-git.ts";
import { checkThreadOverlap, partialOverlap } from "../git/thread-overlap.ts";
import type { HostState } from "./host-state.ts";
import type { HostContext } from "./host-context.ts";

interface Edits {
  head: GitHead;
  paths: Map<string, number>;
}

const EDIT_TTL = 10 * 60_000;

// Keep a bounded digest instead of retaining names from the provider's event stream.
function editKey(path: string) {
  return createHash("sha256").update(path).digest("base64");
}

function available(ctx: HostContext, { threadId, cwd }: ThreadOverlapTarget) {
  const state = ctx.state;
  const next = state.nextWorkspaces.get(threadId);

  if (!threadId || state.closedThreads.has(threadId) || state.unloadingThreads.has(threadId) || (next && next !== cwd))
    return false;

  try {
    ctx.ops.checkCwd(cwd);

    return true;
  } catch {
    return false;
  }
}

/** Per worker link. A file's presence in a shared Git status alone never attributes it to a thread. */
export class ThreadOverlapReader {
  readonly #edits = new Map<string, Edits>();
  readonly #pending = new Map<string, Promise<ThreadOverlapSnapshot>>();
  #connection = new AbortController();

  observe(state: HostState, event: ThreadEvent) {
    const { threadId, turnId, body } = event;

    if (body.case !== "itemCompleted" || !turnId || !state.running.has(`${threadId}/${turnId}`)) return;
    const item = body.value.item;

    if (item?.status !== ItemStatus.COMPLETED || item.parentItemId || item.content.case !== "fileChange") return;
    const cwd = state.cwds.get(threadId);
    const head = cwd && state.heads.current(threadId, cwd);

    if (!head || !cwd) return;
    let edits = this.#edits.get(threadId);

    if (edits?.head !== head) {
      if (this.#edits.size >= 128) this.#edits.delete(this.#edits.keys().next().value!);
      edits = { head, paths: new Map() };
      this.#edits.set(threadId, edits);
    }

    for (const { path, movePath } of item.content.value.changes.slice(0, 64)) {
      for (const name of [path, movePath]) {
        if (!name || name.length > 4096) continue;
        const absolute = resolve(cwd, name);

        if (!isWithin(cwd, absolute)) continue;
        const key = editKey(absolute);
        edits.paths.delete(key);

        if (edits.paths.size >= 128) edits.paths.delete(edits.paths.keys().next().value!);
        edits.paths.set(key, performance.now() + EDIT_TTL);
      }
    }
  }

  forget(threadId: string) {
    this.#edits.delete(threadId);
  }

  clear() {
    this.#connection.abort();
    this.#connection = new AbortController();
    this.#pending.clear();
    this.#edits.clear();
  }

  async read(ctx: HostContext, request: CheckThreadOverlap) {
    const { target, peers } = request;

    if (
      !target ||
      peers.length > OVERLAP_CANDIDATES ||
      !available(ctx, target) ||
      request.expiresAtMs <= BigInt(Date.now())
    )
      return partialOverlap();

    const key = JSON.stringify([target, peers]);
    const current = this.#pending.get(key);

    if (current) return current;

    if (this.#pending.size >= 2) return partialOverlap();
    const signal = this.#connection.signal;
    const scan = this.#scan(ctx, request, target, signal).catch(partialOverlap);
    this.#pending.set(key, scan);

    try {
      return await scan;
    } finally {
      if (this.#pending.get(key) === scan) this.#pending.delete(key);
    }
  }

  #recent(state: HostState, thread: ThreadOverlapTarget, checkout: Checkout) {
    const edits = this.#edits.get(thread.threadId);

    if (!edits || edits.head !== state.heads.current(thread.threadId, thread.cwd)) return;

    // A branch switch can reach Git before the filesystem watch has delivered its event.
    const { branch, detachedCommit } = edits.head;

    if (
      branch
        ? checkout.ref !== `refs/heads/${branch}`
        : checkout.ref !== "HEAD" || !checkout.head.startsWith(detachedCommit)
    )
      return;

    return edits.paths;
  }

  async #scan(ctx: HostContext, request: CheckThreadOverlap, target: ThreadOverlapTarget, signal: AbortSignal) {
    const peers = request.peers.filter((peer) => available(ctx, peer));
    const keys = new Map<string, string>();

    const result = await checkThreadOverlap({ ...request, peers }, signal, (checkout, peer, paths) => {
      const ours = this.#recent(ctx.state, target, checkout);
      const theirs = this.#recent(ctx.state, peer, checkout);

      if (!ours || !theirs) return;

      const now = performance.now();
      const edited = new Set<string>();

      for (const name of paths) {
        const key = keys.get(name) ?? editKey(resolve(target.cwd, name));
        keys.set(name, key);

        if ((ours.get(key) ?? 0) > now && (theirs.get(key) ?? 0) > now) edited.add(name);
      }

      return edited;
    });

    if (signal.aborted || !available(ctx, target)) return partialOverlap();
    result.incomplete ||= peers.length !== request.peers.length;

    result.matches = result.matches.filter((match) => {
      const peer = peers.find((entry) => entry.threadId === match.threadId);

      if (peer && available(ctx, peer)) return true;
      result.incomplete = true;

      return false;
    });

    return result;
  }
}
