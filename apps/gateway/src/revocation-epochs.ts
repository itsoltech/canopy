/** One check that began before its first await and must reject a key revoked since then. */
export interface RevocationCheck {
  /** True when `key` was revoked after this check began. Call it synchronously before acting on the result. */
  revoked(key: string): boolean;
  /** Ends the check; entries no open check can observe are dropped. Safe to call more than once. */
  end(): void;
}

/**
 * Per-key revocation epochs for checks that span awaits, such as a credential lookup followed by
 * registration. Revoking one key fails only the open checks that later resolve to that key. Entries are
 * kept only while a check that began before them is still open. Past `limit` distinct keys, the history
 * collapses into one revocation of every key, which fails every open check instead of forgetting one.
 */
export class RevocationEpochs {
  #clock = 0;
  readonly #revoked = new Map<string, number>();
  /** Epoch of the last revocation of every key, or -1. */
  #all = -1;
  /** Open checks by start epoch. Starts never decrease, so insertion order is ascending. */
  readonly #open = new Map<number, number>();

  constructor(readonly limit = 1024) {}

  /** Distinct keys currently remembered. */
  get retained() {
    return this.#revoked.size;
  }

  begin(): RevocationCheck {
    const start = this.#clock;
    this.#open.set(start, (this.#open.get(start) ?? 0) + 1);
    let open = true;

    return {
      revoked: (key) => Math.max(this.#revoked.get(key) ?? -1, this.#all) > start,
      end: () => {
        if (!open) return;
        open = false;
        this.#close(start);
      },
    };
  }

  revoke(key: string) {
    // A check that begins later reads the database after this revocation and needs no entry.
    if (!this.#open.size) return;

    if (!this.#revoked.has(key) && this.#revoked.size >= this.limit) this.revokeAll();
    else this.#revoked.set(key, ++this.#clock);
  }

  revokeAll() {
    if (!this.#open.size) return;
    this.#all = ++this.#clock;
    // Every remembered key is older than `#all` and adds nothing.
    this.#revoked.clear();
  }

  #close(start: number) {
    const left = (this.#open.get(start) ?? 1) - 1;

    if (left > 0) this.#open.set(start, left);
    else this.#open.delete(start);

    const [oldest] = this.#open.keys();

    if (oldest === undefined) {
      this.#revoked.clear();
      this.#all = -1;

      return;
    }

    for (const [key, epoch] of this.#revoked) if (epoch <= oldest) this.#revoked.delete(key);
  }
}
