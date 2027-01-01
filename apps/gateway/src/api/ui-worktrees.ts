import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { type GatewayCore } from "../core/core.ts";
import { guard, toConnectError } from "./ui-errors.ts";
import type { UiHandlers } from "./ui-service.ts";
import { ThreadFiles } from "../files/thread-files.ts";
import { ThreadDiff } from "../files/thread-diff.ts";
import { ThreadDirectory } from "../files/thread-directory.ts";
import { ThreadHighlight } from "../files/thread-highlight.ts";
import { ThreadWatch } from "../files/thread-watch.ts";
import { Code, ConnectError } from "@connectrpc/connect";
import { localService, ownerActor } from "./actor.ts";
import { refuseFrozen } from "./routed-context.ts";

type WorktreeHandlers = Pick<
  UiHandlers,
  | "continueThreadInWorktree"
  | "getWorktreeSettings"
  | "updateWorktreeSettings"
  | "listGitRefs"
  | "listWorkspaceBranches"
  | "switchWorkspaceBranch"
  | "listThreadBranches"
  | "switchThreadBranch"
  | "getThreadGitStatus"
  | "pullThreadOrigin"
  | "listWorktrees"
  | "cleanupWorktrees"
  | "removeWorktree"
  | "cleanUpFailedWorktree"
  | "revealWorktree"
  | "revealThreadDirectory"
  | "readThreadFile"
  | "listThreadDirectory"
  | "listThreadDiff"
  | "readThreadDiff"
  | "getThreadFileHighlight"
  | "watchThreadFiles"
  | "writeThreadFile"
  | "creativeEdit"
  | "deleteThreadFile"
  | "openThreadFile"
  | "revealThreadFile"
  | "revealDesktopThreadFile"
>;

/** Git worktrees (docs/worktrees.md): settings scopes and the composer's refs; a thread's folder and files. */
export function worktreesHandlers(core: GatewayCore): WorktreeHandlers {
  const worktrees = core.worktrees;
  const branches = worktrees.threadBranches;
  const workspaceBranches = worktrees.workspaceBranches;
  const files = new ThreadFiles(core);
  const directory = new ThreadDirectory(core);
  const diff = new ThreadDiff(core);
  const highlight = new ThreadHighlight(core);
  const watch = new ThreadWatch(core);

  return {
    continueThreadInWorktree: (request) =>
      guard(async () => create(ui.CreateThreadResponseSchema, { thread: await worktrees.continueThread(request) })),
    listWorkspaceBranches: (request) => guard(() => workspaceBranches.list(request)),
    switchWorkspaceBranch: (request) => guard(() => workspaceBranches.switch(request)),
    listThreadBranches: (request) => guard(() => branches.list(request)),
    getThreadGitStatus: (request) => guard(() => branches.status(request)),
    pullThreadOrigin: (request) => guard(() => branches.pull(request)),
    switchThreadBranch: (request) => guard(() => branches.switch(request)),
    getWorktreeSettings: (request) => guard(() => worktrees.getWorktreeSettings(request)),
    updateWorktreeSettings: (request) => guard(() => worktrees.updateWorktreeSettings(request)),
    listGitRefs: (request) => guard(() => worktrees.listGitRefs(request)),
    listWorktrees: (request) => guard(() => worktrees.listWorktrees(request)),
    cleanupWorktrees: (request) => guard(() => worktrees.cleanupWorktrees(request)),
    removeWorktree: (request) => guard(() => worktrees.removeWorktree(request)),
    cleanUpFailedWorktree: (request, context) =>
      guard(async () => {
        await worktrees.cleanUpFailedWorktree(request, context.signal);

        return {};
      }),
    revealWorktree: (request) =>
      guard(async () => {
        await worktrees.revealWorktree(request);

        return {};
      }),
    revealThreadDirectory: (request) =>
      guard(async () => {
        await branches.reveal(request);

        return {};
      }),
    readThreadFile: (request, context) => guard(() => files.read(request, context.signal)),
    listThreadDiff: (request) => guard(() => diff.list(request)),
    readThreadDiff: (request) => guard(() => diff.read(request)),
    listThreadDirectory: (request) => guard(() => directory.list(request)),
    getThreadFileHighlight: (request) => guard(() => highlight.read(request)),
    watchThreadFiles: async function* (request, context) {
      try {
        yield* watch.watch(request, context.signal);
      } catch (cause) {
        throw toConnectError(cause);
      }
    },
    writeThreadFile: (request) => guard(() => files.write(request)),
    creativeEdit: (request, context) =>
      guard(async () => {
        if (!ownerActor(core, context))
          throw new ConnectError("Open this thread on its home gateway to edit the preview.", Code.PermissionDenied);
        // Local-only calls skip the move check used by forwarded thread writes.
        await refuseFrozen(core, context.method, request);

        return files.creativeEdit(request);
      }),
    deleteThreadFile: (request) =>
      guard(async () => {
        await files.delete(request);

        return {};
      }),
    openThreadFile: (request, context) =>
      guard(async () => {
        if (core.role !== "desktop" || !localService(context))
          throw new ConnectError("Open files from the Canopy app on this computer.", Code.PermissionDenied);
        await files.open(request);

        return {};
      }),
    revealThreadFile: (request, context) =>
      guard(async () => {
        if (core.role !== "desktop" || !localService(context))
          throw new ConnectError("Reveal files from the Canopy app on this computer.", Code.PermissionDenied);
        await files.reveal(request);

        return {};
      }),
    revealDesktopThreadFile: (request, context) =>
      guard(async () => {
        const actor = ownerActor(core, context);

        if (actor?.authKind !== "device" || actor.clientKind !== "desktop")
          throw new ConnectError("Paired desktop required", Code.PermissionDenied);
        const worker = () => core.desktopControl.confirmedWorker(actor.deviceId, request.sessionId);

        if (!worker()) throw new ConnectError("Desktop session not confirmed", Code.PermissionDenied);
        await files.reveal(request, worker);

        return {};
      }),
  };
}
