import type { ThreadRow } from "../store/index.ts";
import { renameResearchTree } from "../store/autoresearch-worktrees.ts";
import type { WorktreeRow } from "../store/worktrees.ts";
import { branchPrompt, semanticBranch, unclearBranch } from "./branch-names.ts";
import { storeRun, type WorktreeHost } from "./ports.ts";

/**
 * Generated branch names (docs/worktrees.md, "Nazwy gałęzi"). A SEMANTIC worktree starts on a provisional name.
 * The gateway asks the text-generation model for `<type>/<slug>` after creation (first message) and after the next
 * turns (the conversation so far), until a name is set or MAX_ATTEMPTS are used. The worker renames only while the
 * branch is still checked out, has no upstream, was never pushed and HEAD never left it. Nothing here can fail the
 * thread: every failure keeps the current name.
 */

export const MAX_ATTEMPTS = 3;

const RENAME_TIMEOUT_MS = 20_000;

/**
 * Per gateway: worktrees with a generation in flight (one at a time) and the conversation each was last asked
 * about (the same text is not asked twice, e.g. a first turn that ended without an answer). The database claim
 * counts the attempts.
 */
interface NamingJob {
  readonly thread: ThreadRow;
  readonly context: () => Promise<string>;
}

const naming = new WeakMap<
  WorktreeHost,
  { running: Set<string>; asked: Map<string, string>; pending: Map<string, NamingJob> }
>();

function namingState(host: WorktreeHost) {
  let state = naming.get(host);

  if (!state) naming.set(host, (state = { running: new Set(), asked: new Map(), pending: new Map() }));

  return state;
}

/** The conversation as the prompt shows it: the user's requests and the agent's latest answer. */
function conversation(context: { requests: readonly string[]; answer: string }): string {
  if (!context.requests.length) return "";

  return [...context.requests.map((r) => `User: ${r}`), ...(context.answer ? [`Agent: ${context.answer}`] : [])].join(
    "\n\n",
  );
}

async function attempt(
  host: WorktreeHost,
  thread: ThreadRow,
  worktreeId: string,
  context: () => Promise<string>,
): Promise<void> {
  const connection = host.connection(thread.worker_id ?? "");

  if (!connection?.isOpen) return;
  const capable = connection.hello.capabilities.includes("provisional_branches");
  const text = await context();
  const { asked } = namingState(host);

  if (!text.trim() || asked.get(worktreeId) === text) return;
  // An older worker cannot tell a pushed or switched branch: one attempt, at creation (as before).
  const worktree = await storeRun(host, (s) => s.claimBranchName(worktreeId, capable ? MAX_ATTEMPTS : 1));

  if (!worktree || worktree.worker_id !== thread.worker_id) {
    asked.delete(worktreeId);

    return;
  }

  asked.set(worktreeId, text);
  const { text: answer, version } = await host.generateText(thread, () => branchPrompt(text));

  if (unclearBranch(answer)) {
    host.log(`worktree ${worktreeId}: task unclear; branch name deferred`);

    return;
  }

  const name = semanticBranch(answer);

  if (!name) {
    host.log(`worktree ${worktreeId}: branch name response invalid; kept`);

    return;
  }

  if (name !== worktree.branch) await rename(host, worktree, name, capable, version);
}

async function rename(host: WorktreeHost, worktree: WorktreeRow, name: string, provisional: boolean, version: bigint) {
  const connection = host.connection(worktree.worker_id);

  if (!connection?.isOpen) {
    host.log(`worktree ${worktree.id}: branch rename worker offline; kept`);

    return;
  }

  const wait = await host.withGenerationVersion(version, () =>
    connection.handoffGeneration(
      {
        case: "renameWorktreeBranch",
        value: {
          path: worktree.path,
          fromBranch: worktree.branch,
          toBranch: name,
          location: worktree.location,
          provisional,
        },
      },
      RENAME_TIMEOUT_MS,
    ),
  );

  const result = await wait();

  if (!result?.ok) {
    host.log(`worktree ${worktree.id}: branch rename failed; kept`);

    return; // git busy or offline: a later turn may try again
  }

  const renamed = result.worktree?.renamed ? result.worktree.branch : undefined;

  namingState(host).asked.delete(worktree.id);

  if (!renamed) {
    // The worker refused for good: pushed, upstream, switched or renamed by hand.
    await storeRun(host, (s) => s.keepBranch(worktree.id));
    host.log(`worktree ${worktree.id}: branch rename refused; kept`);

    return;
  }

  const threads = await host.actions.transaction(async () => {
    const ids = await storeRun(host, (s) => s.renameWorktree(worktree.id, worktree.branch, renamed));
    await host.actions.run(renameResearchTree(worktree, renamed));

    return ids;
  });

  for (const id of threads) await host.broadcastThread(id);
}

function launch(host: WorktreeHost, thread: ThreadRow, worktreeId: string, context: () => Promise<string>) {
  const { running, pending } = namingState(host);

  if (running.has(worktreeId)) {
    pending.set(worktreeId, { thread, context });
    host.log(`worktree ${worktreeId}: branch name check deferred until current generation completes`);

    return;
  }

  running.add(worktreeId);
  void attempt(host, thread, worktreeId, context)
    .catch(() => host.log(`worktree ${worktreeId}: branch name unavailable; kept`))
    .finally(() => {
      running.delete(worktreeId);
      const next = pending.get(worktreeId);
      pending.delete(worktreeId);

      if (next) launch(host, next.thread, worktreeId, next.context);
    });
}

/** Right after creation, from the first message: the thread is already running on the provisional name. */
export function nameBranchLater(
  host: WorktreeHost,
  thread: ThreadRow,
  message: string,
  worktree: Pick<WorktreeRow, "id">,
): void {
  if (host.actions.defer(() => nameBranchLater(host, thread, message, worktree))) return;
  launch(host, thread, worktree.id, async () => conversation({ requests: [message], answer: "" }));
}

/** After a turn or spoken request, check the conversation if the branch still has a provisional name. */
export function nameBranchFromConversation(host: WorktreeHost, threadId: string): void {
  if (host.actions.defer(() => nameBranchFromConversation(host, threadId))) return;
  void (async () => {
    const thread = await storeRun(host, (s) => s.thread(threadId));

    if (!thread.worktree_id || thread.worktree?.branch_source !== "provisional" || thread.worktree.removed_at) return;

    launch(host, thread, thread.worktree_id, async () =>
      conversation(await storeRun(host, (s) => s.branchContext(threadId))),
    );
  })().catch(() => host.log(`thread ${threadId}: branch name check unavailable`));
}
