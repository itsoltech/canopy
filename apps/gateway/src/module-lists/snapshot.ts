import { randomBytes } from "node:crypto";
import { Code, ConnectError } from "@connectrpc/connect";

export const changedModuleList = () =>
  new ConnectError("The list changed. Refresh to continue.", Code.FailedPrecondition);

interface Generation<Row, Source> {
  expires: number;
  binding: string;
  revision: string;
  items: readonly Row[];
  sources: readonly Source[];
  cursors: string[];
  positions: Map<string, number>;
}

/** Retain immutable generations, including their first page, for an owner on this gateway. */
export class ModuleSnapshots<Row, Source> {
  readonly #owners = new Map<string, Map<string, Generation<Row, Source>>>();

  constructor(
    readonly now: () => number,
    readonly ttl = 300_000,
  ) {}

  start(
    owner: string,
    binding: string,
    revision: string,
    items: readonly Row[],
    sources: readonly Source[],
    limit: number,
  ) {
    const generations = this.#owned(owner);

    const cursors = Array.from({ length: Math.max(1, Math.ceil(items.length / limit)) }, () =>
      randomBytes(16).toString("base64url"),
    );

    const first = cursors[0]!;

    const generation = {
      expires: this.now() + this.ttl,
      binding,
      revision,
      items,
      sources,
      cursors,
      positions: new Map(cursors.map((cursor, index) => [cursor, index])),
    };

    generations.set(first, generation);

    while (generations.size > 8) generations.delete(generations.keys().next().value!);

    return this.#page(generation, 0, limit);
  }

  resume(owner: string, binding: string, revision: string, cursor: string, limit: number) {
    const generations = this.#owned(owner);

    for (const [first, generation] of generations) {
      const index = generation.positions.get(cursor);

      if (index === undefined) continue;

      if (generation.binding !== binding) break;

      generations.delete(first);

      if (generation.revision !== revision) break;
      generations.set(first, generation);

      return this.#page(generation, index, limit);
    }

    throw changedModuleList();
  }

  #owned(owner: string) {
    const generations = this.#owners.get(owner) ?? new Map<string, Generation<Row, Source>>();

    for (const [key, generation] of generations) if (generation.expires <= this.now()) generations.delete(key);
    this.#owners.delete(owner);
    this.#owners.set(owner, generations);

    while (this.#owners.size > 8) this.#owners.delete(this.#owners.keys().next().value!);

    return generations;
  }

  #page(generation: Generation<Row, Source>, index: number, limit: number) {
    return {
      items: generation.items.slice(index * limit, (index + 1) * limit),
      sources: [...generation.sources],
      nextCursor: generation.cursors[index + 1] ?? "",
      snapshot: generation.cursors[0]!,
    };
  }
}
