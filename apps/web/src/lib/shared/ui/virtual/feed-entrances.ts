export interface Entrance {
  readonly kind: "rise" | "reveal" | "unfold" | "expand";
  readonly order: number;
}

/**
 * How the feed's rows enter: rows added at the end after the first snapshot rise in, rows inserted between known
 * ones enter as the feed's `inserted` says (staggered), each once, when it first mounts.
 */
export class FeedEntrances {
  /** Keys shown so far (undefined until the first rows); rows that arrive later enter until they mount. */
  private known: Set<string> | undefined;
  private readonly entering = new Map<string, Entrance>();
  private frame = 0;
  private disclosure: string | undefined;

  /** The next structural update can expand the newly exposed rows directly after this header. */
  unfoldAfter(rowKey: string): void {
    this.disclosure = rowKey;
    this.clearNextFrame();
  }

  /** Classifies new keys and returns the header whose rows are expanding, if any. */
  update(
    keys: readonly string[],
    inserted: (at: number) => "unfold" | "reveal" | undefined,
    replacesTail?: (at: number) => boolean,
  ): string | undefined {
    if (keys.length === 0) return;
    const disclosure = this.disclosure;
    this.disclosure = undefined;
    let expanded: string | undefined;

    if (this.known) {
      const known = this.known;
      let last = -1;
      keys.forEach((rowKey, at) => {
        if (known.has(rowKey)) last = at;
      });
      let order = 0;
      let unfolding = false;
      let replaced = false;

      keys.forEach((rowKey, at) => {
        if (known.has(rowKey)) {
          unfolding = rowKey === disclosure;

          return;
        }

        const kind = unfolding || at <= last ? inserted(at) : undefined;

        if (unfolding && kind === "unfold") {
          this.entering.set(rowKey, { kind: "expand", order: 0 });
          expanded = disclosure;
        } else if (at > last) {
          // A separator may precede the replacement, and more rows may follow it.
          if (!replaced && replacesTail?.(at)) replaced = true;
          else this.entering.set(rowKey, { kind: "rise", order: 0 });
        } else if (kind) this.entering.set(rowKey, { kind, order: order++ });
      });
    }

    // The first rows (a thread just opened) appear as they are: no entrance, they replace the placeholder at once.
    // What did not mount with this update (scrolled away) is not new any more.
    this.clearNextFrame();
    this.known = new Set(keys);

    return expanded;
  }

  private clearNextFrame(): void {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => {
      this.entering.clear();
      this.disclosure = undefined;
    });
  }

  /** How a row enters the first time it mounts (once), if it is new. */
  take(rowKey: string): Entrance | undefined {
    const enter = this.entering.get(rowKey);
    this.entering.delete(rowKey);

    return enter;
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
  }
}
