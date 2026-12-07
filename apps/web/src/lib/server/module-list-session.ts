import { randomBytes } from "node:crypto";
import { Code, ConnectError } from "@connectrpc/connect";

export type ModuleHomePosition = { homeId: string } & (
  | { homePageCursor: string; consumedOffset: number }
  | { projectAbsent: true }
);

export const restartModuleList = () =>
  new ConnectError("The list changed. Refresh to continue.", Code.FailedPrecondition);

/** Only positions live across HTTP requests. All row and source data comes from an authorized home read. */
export class ModuleListSession {
  readonly #positions = new Map<
    string,
    {
      binding: string;
      key: string;
      expires: number;
      positions: readonly ModuleHomePosition[];
    }
  >();
  readonly #lifetime = new AbortController();

  constructor(readonly now = Date.now) {}

  signal(request: AbortSignal) {
    return AbortSignal.any([request, this.#lifetime.signal]);
  }

  resume(binding: string, cursor: string) {
    this.#lifetime.signal.throwIfAborted();
    const next = this.#positions.get(cursor);

    if (next && next.binding === binding && next.expires > this.now()) {
      this.#positions.delete(cursor);
      this.#positions.set(cursor, next);

      return next.positions;
    }

    throw restartModuleList();
  }

  store(binding: string, positions: readonly ModuleHomePosition[]) {
    this.#lifetime.signal.throwIfAborted();
    const now = this.now();
    const key = JSON.stringify(positions);

    for (const [cursor, next] of this.#positions) {
      if (next.expires <= now) this.#positions.delete(cursor);
      else if (next.binding === binding && next.key === key) {
        this.#positions.delete(cursor);
        this.#positions.set(cursor, next);

        return cursor;
      }
    }

    const cursor = randomBytes(16).toString("base64url");
    this.#positions.set(cursor, { binding, key, positions, expires: now + 300_000 });

    while (this.#positions.size > 64) this.#positions.delete(this.#positions.keys().next().value!);

    return cursor;
  }

  close() {
    this.#lifetime.abort();
    this.#positions.clear();
  }
}
