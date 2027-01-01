import { isEntityId } from "@canopy/domain/computers";
import type { ui } from "@canopy/contracts";
import type { File } from "expo-file-system";
import type { MobileComposerState } from "./store";

export interface DraftLocation {
  projectId: string;
  workspaceId: string;
  workerId: string;
  /** Absent until Git reports the default. Empty means the current checkout. */
  worktreeId?: string;
  baseRef?: string;
  taskId?: string;
}

interface Entry extends DraftLocation {
  draftId: string;
  requestId: string;
}

function read(raw: string): Entry | undefined {
  const values = new URLSearchParams(raw);
  const draftId = values.get("id");
  const requestId = values.get("request");
  const projectId = values.get("project");
  const workspaceId = values.get("workspace");
  const workerId = values.get("worker");
  const worktreeId = values.get("worktree");
  const baseRef = values.get("base");
  const taskId = values.get("task");

  if (!draftId || !requestId || !projectId || !workspaceId || !workerId) return;

  if (![draftId, requestId, projectId, workspaceId, workerId].every(isEntityId)) return;

  if (worktreeId && !isEntityId(worktreeId)) return;

  return {
    draftId,
    requestId,
    projectId,
    workspaceId,
    workerId,
    ...(worktreeId !== null && { worktreeId }),
    ...(baseRef !== null && { baseRef }),
    ...(taskId && { taskId }),
  };
}

/** One pairing's single new-thread draft. Never change its shared sync target to remember a local selection. */
export class DraftPlacement {
  #entry?: Entry;
  #writes = Promise.resolve();
  #closed = false;
  constructor(private readonly file: File) {}

  async restore() {
    try {
      const entry = read(await this.file.text());

      if (entry) this.#entry = entry;
    } catch {
      // Keep the draft and require an explicit choice on resume.
    }
  }

  get(draft: MobileComposerState): DraftLocation | undefined {
    const entry = this.#entry;

    return entry && entry.draftId === draft.id && entry.requestId === draft.requestId ? entry : undefined;
  }

  remember(
    draft: MobileComposerState,
    workspace: ui.Workspace,
    choice?: Pick<DraftLocation, "worktreeId" | "baseRef" | "taskId">,
  ) {
    if (this.#closed || draft.local.closed || draft.locked) return;
    const { id: workspaceId, projectId, workerId } = workspace;
    const saved = this.get(draft);
    const taskId = choice?.taskId ?? saved?.taskId;

    if (
      saved &&
      saved.projectId === projectId &&
      saved.workspaceId === workspaceId &&
      saved.workerId === workerId &&
      saved.taskId === taskId &&
      saved.worktreeId === choice?.worktreeId &&
      saved.baseRef === choice?.baseRef
    )
      return;
    this.#entry = {
      draftId: draft.id,
      requestId: draft.requestId,
      projectId,
      workspaceId,
      workerId,
      ...choice,
      ...(taskId && { taskId }),
    };

    const params = new URLSearchParams({
      id: draft.id,
      request: draft.requestId,
      project: projectId,
      workspace: workspaceId,
      worker: workerId,
    });

    if (taskId) params.set("task", taskId);

    if (choice?.worktreeId !== undefined) params.set("worktree", choice.worktreeId);

    if (choice?.baseRef !== undefined) params.set("base", choice.baseRef);
    this.#writes = this.#writes
      .then(async () => {
        await this.file.write(params.toString());
      })
      .catch(() => {
        // Keep the in-memory selection. A draft can still be recovered without a saved location.
      });
  }

  close() {
    this.#closed = true;

    return this.#writes;
  }
}
