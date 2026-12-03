/** A new snapshot supersedes an automatic refresh still waiting for transport capacity. */
export class SnapshotWriter {
  #revision = 0n;
  #refresh: AbortController | undefined;

  async write(revision: bigint, send: (signal?: AbortSignal) => Promise<void | boolean> | void, refresh: boolean) {
    // A slower database read can finish after the newer revision has already started admission.
    if (revision < this.#revision) return;
    this.#revision = revision;
    this.#refresh?.abort();
    const controller = refresh ? new AbortController() : undefined;
    this.#refresh = controller;

    try {
      await send(controller?.signal);
    } catch (error) {
      if (!controller?.signal.aborted) throw error;
    } finally {
      if (this.#refresh === controller) this.#refresh = undefined;
    }
  }
}
