import type { SQLQueryBindings } from "bun:sqlite";
import { Predicate } from "effect";

/** Fixed-width UTC text matches imported PostgreSQL timestamps down to the microsecond. */
export function sqliteTimestamp(date: Date): string {
  return date.toISOString().replace(/Z$/, "000Z");
}

export function sqliteBindings(params: ReadonlyArray<unknown>): SQLQueryBindings[] {
  return params.map((value) => {
    if (value instanceof Date) return sqliteTimestamp(value);

    if (Predicate.isBigInt(value)) {
      if (BigInt.asIntN(64, value) !== value) throw new RangeError("SQLite INTEGER is signed 64-bit");

      return value;
    }

    if (
      value === null ||
      Predicate.isBoolean(value) ||
      Predicate.isNumber(value) ||
      Predicate.isString(value) ||
      value instanceof Uint8Array ||
      value instanceof Int8Array
    )
      return value;

    throw new TypeError("SQLite parameters must be scalars. Serialize arrays and JSON before binding.");
  });
}
