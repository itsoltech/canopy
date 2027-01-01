import { commandMatcher, type FuzzyMatch, type Searchable } from "./fuzzy.ts";

export interface SearchBatch {
  readonly size: number;
  readonly changes: readonly (Searchable & { index: number })[];
  readonly query: string;
  readonly limit: number | undefined;
}

export type ThreadMatches = Map<number, FuzzyMatch>;

const threads: Searchable[] = [];

self.onmessage = ({ data }: MessageEvent<SearchBatch>) => {
  threads.length = data.size;

  for (const change of data.changes) threads[change.index] = change;

  const match = commandMatcher(data.query);
  const hits: [number, FuzzyMatch][] = [];

  for (const [index, thread] of threads.entries()) {
    const result = match(thread);

    if (result) hits.push([index, result]);
  }

  // Thread destinations have no rank. Stable ties follow the palette's activity order.
  if (data.limit !== undefined && hits.length > data.limit) {
    hits.sort((a, b) => b[1].score - a[1].score);
    hits.length = data.limit;
  }

  self.postMessage(new Map(hits) satisfies ThreadMatches);
};
