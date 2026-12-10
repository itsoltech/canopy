import { readDiffComment, selectionSpan, type DiffCommentContext, type DiffSelectionRange } from "./diff-comment.ts";
import type { DiffState } from "./diff-state.svelte.ts";

type SelectionPoint = Omit<DiffSelectionRange, "last">;

export class DiffSelection {
  range = $state.raw<DiffSelectionRange>();
  extending = $state(false);
  error = $state("");
  context = $state.raw<DiffCommentContext>();
  commentOpen = $state(false);
  #read = $state.raw<AbortController>();

  get reading(): boolean {
    return Boolean(this.#read);
  }

  pick(point: SelectionPoint, extend: boolean): void {
    const range = this.range;
    const extending = range && (extend || this.extending);

    if (
      extending &&
      (range.path !== point.path || range.side !== point.side || range.snapshotId !== point.snapshotId)
    ) {
      this.error = "Choose a line number on the same side of this file.";

      return;
    }

    this.clear();
    this.range = extending ? { ...range, last: point.first } : { ...point, last: point.first };
  }

  toggleRange(): void {
    this.extending = !this.extending;
    this.error = "";
  }

  clear(): void {
    this.#read?.abort();
    this.#read = undefined;
    this.range = undefined;
    this.extending = false;
    this.error = "";
  }

  reset(): void {
    this.clear();
    this.commentOpen = false;
    this.context = undefined;
  }

  async compose(state: DiffState): Promise<void> {
    const range = this.range;

    if (!range || this.#read || state.pages.invalidSnapshot || range.snapshotId !== state.snapshotId) return;
    const [start, end] = selectionSpan(range);
    const { path, side, snapshotId } = range;
    const review = state.review;

    if (
      review.draft.comments.some(
        (comment) =>
          comment.path === path &&
          comment.side === side &&
          comment.snapshotId === snapshotId &&
          comment.line === start.line &&
          (comment.endLine ?? comment.line) === end.line,
      )
    ) {
      this.clear();
      review.open = true;

      return;
    }

    this.extending = false;
    this.error = "";
    const controller = new AbortController();
    this.#read = controller;

    try {
      const result = await readDiffComment(
        state.view.threadId,
        range,
        (path, offset) => state.pages.row(path, offset).line,
        controller.signal,
      );

      if (controller.signal.aborted || snapshotId !== state.snapshotId || review.open) return;

      if ("invalidSnapshot" in result) {
        state.pages.invalidate(snapshotId, result.invalidSnapshot);
      } else if ("error" in result) {
        this.error = result.error;
      } else if (!state.pages.invalidSnapshot) {
        this.context = result.context;
        this.commentOpen = true;
      }
    } catch {
      if (!controller.signal.aborted && snapshotId === state.snapshotId)
        this.error = "The selected lines could not be loaded. Check the connection, then try again.";
    } finally {
      if (this.#read === controller) this.#read = undefined;
    }
  }
}
