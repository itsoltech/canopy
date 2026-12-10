import type { Timestamp } from "@bufbuild/protobuf/wkt";
import { Effect } from "effect";

export function compareModuleRows(a: Timestamp | undefined, b: Timestamp | undefined, aKey: string, bKey: string) {
  const seconds = (b?.seconds ?? 0n) - (a?.seconds ?? 0n);

  if (seconds) return seconds > 0n ? 1 : -1;

  return (b?.nanos ?? 0) - (a?.nanos ?? 0) || (aKey < bKey ? -1 : Number(aKey > bKey));
}

export function readSourcePages<Input, Output>(sources: readonly Input[], read: (source: Input) => Promise<Output>) {
  return Effect.runPromise(
    Effect.forEach(sources, (source) => Effect.tryPromise(() => read(source)), { concurrency: 4 }),
  );
}
