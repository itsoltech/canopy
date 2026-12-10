import { goto, type Navigation } from "$app/navigation";
import { viewOf, type ViewId } from "./views.ts";

/** The page a view's landing page is replacing itself with right now (`restoreViewPage`). */
let restoring: string | undefined;

/**
 * Replaces a view's landing page with the page it restores (`/bots` → the last opened bot). A drawer opened to show
 * that view stays open for this one replacement.
 */
export function restoreViewPage(href: string): Promise<void> {
  restoring = href;

  return goto(href, { replace: true });
}

type Stage = "chosen" | "arriving" | "arrived";

/**
 * Keeps the narrow-screen drawer open for one choice in its rail: the navigation into the chosen view and, once that
 * arrived, at most one `restoreViewPage` replacement within the view. Any other navigation ends it, and so do a
 * cancelled or failed arrival, the drawer closing and the user acting in its sidebar (`release`).
 */
export class DrawerHold {
  #hold: { readonly view: ViewId; stage: Stage } | undefined;
  /** Answers by navigation target: beforeNavigate and onNavigate see the same target object for one navigation. */
  readonly #answers = new WeakMap<object, boolean>();

  hold(view: ViewId): void {
    this.#hold = { view, stage: "chosen" };
  }

  release(): void {
    this.#hold = undefined;
  }

  /** Whether a navigation keeps the drawer open. Asking again for the same navigation gives the same answer. */
  keeps(navigation: Pick<Navigation, "type" | "to" | "complete">): boolean {
    const { to } = navigation;

    if (!to) {
      this.release();

      return false;
    }

    const answer = this.#answers.get(to);

    if (answer !== undefined) return answer;
    const keep = this.#decide(navigation, to.url);
    this.#answers.set(to, keep);

    if (!keep) this.release();

    return keep;
  }

  #decide(navigation: Pick<Navigation, "type" | "complete">, url: URL): boolean {
    const hold = this.#hold;
    const restored = restoring;
    restoring = undefined;

    if (!hold || viewOf(url.pathname) !== hold.view) return false;

    if (hold.stage === "chosen") {
      hold.stage = "arriving";
      navigation.complete.then(
        () => {
          if (this.#hold === hold) hold.stage = "arrived";
        },
        () => {
          if (this.#hold === hold) this.release();
        },
      );

      return true;
    }

    const restore = hold.stage === "arrived" && navigation.type === "goto" && restored === url.pathname + url.search;

    if (restore) this.release();

    return restore;
  }
}
