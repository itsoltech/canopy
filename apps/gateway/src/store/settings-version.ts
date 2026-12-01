import { Effect } from "effect";
import type { SqlError } from "effect/sql";
import { isUniqueViolation } from "./agent-bus.ts";

/** The write started from an older version: the client reloads and applies its change again. */
export class SettingsConflict extends Error {
  override readonly name = "SettingsConflict";
}

/** Writes `next` if the stored version is still `expected` (0 = nothing stored yet). */
export const writeSettingsRow = <R extends { version: string | bigint | number }>(input: {
  current: R | undefined;
  expected: bigint;
  next: object;
  insert: (settings: string) => Effect.Effect<readonly R[], SqlError.SqlError>;
  update: (settings: string, version: bigint) => Effect.Effect<readonly R[], SqlError.SqlError>;
}) =>
  Effect.gen(function* () {
    const version = BigInt(input.current?.version ?? 0);

    if (version !== input.expected)
      return yield* Effect.fail(new SettingsConflict("settings changed elsewhere; reload them"));
    const settings = JSON.stringify(input.next);
    const rows = input.current ? yield* input.update(settings, version) : yield* input.insert(settings);

    if (!rows[0]) return yield* Effect.fail(new SettingsConflict("settings changed elsewhere; reload them"));

    return rows[0];
  }).pipe(
    // Two first writes at once: the loser sees the primary key taken.
    Effect.catchTag("SqlError", (error): Effect.Effect<never, SettingsConflict | SqlError.SqlError> =>
      isUniqueViolation(error)
        ? Effect.fail(new SettingsConflict("settings changed elsewhere; reload them"))
        : Effect.fail(error),
    ),
  );
