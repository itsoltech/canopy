import type { ui } from "@canopy/contracts";

/** A pull request to link to the thread the seeded draft starts, while that draft still names it. */
export interface SeedLink {
  /** The pull request's GitHub URL: linked, and looked for in the draft's text and mentions. */
  url: string;
  /** Workspaces of its repository on its computer; a thread elsewhere gets no link. */
  workspaceIds: readonly string[];
}

/** What a page outside Threads hands to the new-thread page: the start of the first message and a link to keep. */
export interface NewThreadSeed {
  /** Words before the mention or text, such as `Review `; left out when the draft already has text. */
  lead: string;
  /** An issue or pull request the message mentions. */
  issue?: ui.IssueSearchMatch;
  /** Editable text after `lead` when no mention can carry it, such as a pull request URL. */
  text?: string;
  link?: SeedLink;
}

let pending: NewThreadSeed | undefined;

/**
 * One seed at a time, taken once: set it right before opening `/threads/new`, which takes it when its composer
 * mounts. A reload or a later visit finds none; the link it carries is kept with the draft (`link-new-thread`).
 */
export const newThreadSeed = {
  set(seed: NewThreadSeed): void {
    pending = seed;
  },
  take(): NewThreadSeed | undefined {
    const seed = pending;
    pending = undefined;

    return seed;
  },
};
