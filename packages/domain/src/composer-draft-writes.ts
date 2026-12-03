type DraftWrites = Map<string, string | null>;

export interface DraftMigration {
  removeSource(): void;
  alreadyCopied?(key: string): boolean;
}

/** Finish copying the legacy snapshot before committing later edits or deletions. */
export class ComposerDraftWrites {
  #pending: DraftWrites = new Map();
  #migration: (DraftMigration & { pending: DraftWrites }) | undefined;
  #writing: Promise<boolean> | undefined;

  constructor(private readonly persist: (key: string, raw: string | null) => void | Promise<void>) {}

  has(key: string) {
    return this.#pending.has(key);
  }
  set(key: string, raw: string | null) {
    this.#pending.set(key, raw);
  }
  migrate(migration: DraftMigration) {
    if (this.#migration) return;
    this.#migration = { pending: this.#pending, ...migration };
    this.#pending = new Map();
  }
  flush(): boolean | Promise<boolean> {
    return this.#writing ?? this.#drain(new Set());
  }
  #drain(failed: Set<string>): boolean | Promise<boolean> {
    const pending = this.#migration?.pending ?? this.#pending;

    for (const [key, raw] of pending) {
      if (failed.has(key)) continue;

      try {
        if (raw !== null && this.#migration?.alreadyCopied?.(key)) {
          pending.delete(key);
          continue;
        }

        const written = this.persist(key, raw);

        if (written) {
          this.#writing = written
            .then(
              () => {
                if (pending.get(key) === raw) pending.delete(key);
              },
              () => {
                failed.add(key);
              },
            )
            .then(() => {
              this.#writing = undefined;

              return this.#drain(failed);
            });

          return this.#writing;
        }

        pending.delete(key);
      } catch {
        failed.add(key);
      }
    }

    if (failed.size) return false;

    if (!this.#migration) return true;

    try {
      this.#migration.removeSource();
    } catch {
      return false;
    }

    this.#migration = undefined;

    return this.#drain(failed);
  }
}
