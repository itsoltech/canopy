import { goto } from "$app/navigation";
import { page } from "$app/state";
import type { ui } from "@canopy/contracts";
import { newThreadHref } from "#lib/features/tracked/start-thread.ts";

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

/** The workspace a seed opens the new-thread page in. */
export interface SeedPlace {
  projectId: string;
  workspaceId: string;
}

/** A seed with where it was meant to land: the gateway scope and the page's `project` and `workspace`. */
interface Pending {
  seed: NewThreadSeed;
  scope: string;
  projectId: string;
  workspaceId: string;
}

let pending: Pending | undefined;

/** Whether the new-thread page asks for the seed's project and workspace (none for a seed without a place). */
const placedAt = (url: { searchParams: { get(name: string): string | null } }, entry: Pending) =>
  (url.searchParams.get("project") ?? "") === entry.projectId &&
  (url.searchParams.get("workspace") ?? "") === entry.workspaceId;

/**
 * One seed at a time, taken once by the new-thread page it opened, when its composer mounts. The page of another
 * gateway scope or another workspace drops it; so do a navigation that ends elsewhere, a change of gateway scope and
 * leaving the page before it took it. The link it carries is kept with the draft (`link-new-thread`).
 */
export const newThreadSeed = {
  /** Opens the new-thread page of `scope`, placed in `place` when given, with `seed` for its composer. */
  async open(seed: NewThreadSeed, scope: string, place?: SeedPlace): Promise<void> {
    const entry: Pending = {
      seed,
      scope,
      projectId: place?.projectId ?? "",
      workspaceId: place?.workspaceId ?? "",
    };

    pending = entry;
    let arrived = false;

    try {
      await goto(newThreadHref(place));
      arrived = page.url.pathname === "/threads/new" && placedAt(page.url, entry);
    } finally {
      // A cancelled or failed navigation, or one that ended elsewhere, leaves the seed for no page.
      if (pending === entry && !arrived) pending = undefined;
    }
  },
  /** The seed meant for this page: the same gateway scope and the same requested project and workspace. */
  take(scope: string, url: { searchParams: { get(name: string): string | null } }): NewThreadSeed | undefined {
    const entry = pending;
    pending = undefined;

    return entry && entry.scope === scope && placedAt(url, entry) ? entry.seed : undefined;
  },
  drop(): void {
    pending = undefined;
  },
};
