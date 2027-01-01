import { lstat } from "node:fs/promises";
import { join } from "node:path";

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export interface ScratchFolder {
  readonly ownerId: string;
  readonly threadId: string;
  bytes: bigint;
  skippedProject: boolean;
}

/** Only an explicit local inspection retains folder IDs. Reports contain aggregate bytes only. */
export interface ScratchStorage {
  readonly path: string;
  readonly inventory?: ScratchFolder[];
}

/** Before reaching a thread folder, only descend through a pair of real UUID directories. */
export class ScratchDirectory {
  constructor(
    readonly storage: ScratchStorage,
    readonly ownerId?: string,
    readonly folder?: ScratchFolder,
  ) {}

  accepts(name: string, directory: boolean): boolean {
    return !!this.folder || (directory && UUID.test(name));
  }

  child(name: string): ScratchDirectory {
    if (this.folder) return this;

    if (!this.ownerId) return new ScratchDirectory(this.storage, name);
    const folder = { ownerId: this.ownerId, threadId: name, bytes: 0n, skippedProject: false };
    this.storage.inventory?.push(folder);

    return new ScratchDirectory(this.storage, this.ownerId, folder);
  }
}

/** A clone or linked worktree inside scratch is still project data. Never follow its marker. */
export async function hasGitMarker(path: string): Promise<boolean> {
  try {
    await lstat(join(path, ".git"));

    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
    throw error;
  }
}
