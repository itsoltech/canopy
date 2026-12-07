import { isEntityId } from "@canopy/domain/computers";
import { isJsonObject, isString, parseJson, type JsonValue } from "#lib/shared/json.ts";

/** The lists that keep their filters, as their storage key names them. */
export type FeedName = "pull-requests" | "issues";

/** One saved value read back: the filter's value, or undefined to keep the default. */
export type FilterParser<Value> = (saved: JsonValue) => Value | undefined;

/**
 * The filters a list saves, each with the check a saved value must pass. A key without a parser is never written or
 * read: the search text has none.
 */
export type FilterCodec<Filters> = { readonly [Key in keyof Filters]?: FilterParser<Filters[Key]> };

/** Where a feed keeps its filters between visits, by gateway scope. */
export interface FilterStore<Filters> {
  /** The saved filters over the defaults; the defaults alone when nothing valid is saved. */
  read(scope: string): Filters;
  write(scope: string, filters: Filters): void;
  clear(scope: string): void;
}

export const filterStorageKey = (scope: string, feed: FeedName): string => `canopy:list-filters:v1:${scope}:${feed}`;

/** One of a fixed set of values (a state, an involvement). */
export const oneOf =
  <const Value extends string>(values: readonly Value[]): FilterParser<Value> =>
  (saved) =>
    values.find((value) => value === saved);

/** An on/off filter. */
export const flag: FilterParser<boolean> = (saved) => (saved === true || saved === false ? saved : undefined);

/** A Canopy id (a project, an account), also one qualified by a linked computer; empty means no filter. */
export const entityId: FilterParser<string> = (saved) =>
  isString(saved) && (saved === "" || isEntityId(saved)) ? saved : undefined;

const isControl = (char: string) => {
  const code = char.charCodeAt(0);

  return code < 0x20 || code === 0x7f;
};

/** A short name the gateway checks itself (`owner/name`): one line, at most `max` characters. */
export const shortText =
  (max = 200): FilterParser<string> =>
  (saved) =>
    isString(saved) && saved.length <= max && ![...saved].some(isControl) ? saved : undefined;

/**
 * A feed's filters in `localStorage`, apart for each gateway scope. Only keys of the codec are saved, and never
 * `query`. A saved value that fails its parser, an unknown key or unreadable storage leaves the default in place.
 */
export function filterStore<Filters extends object>(
  feed: FeedName,
  defaults: Filters,
  codec: FilterCodec<Filters>,
): FilterStore<Filters> {
  const keys: (keyof Filters & string)[] = [];

  for (const key in codec) if (key !== "query" && codec[key]) keys.push(key);

  return {
    read(scope) {
      const filters = { ...defaults };

      if (!scope) return filters;
      let saved: JsonValue | undefined;

      try {
        saved = parseJson(localStorage.getItem(filterStorageKey(scope, feed)) ?? "");
      } catch {
        // A profile that denies storage lists with the defaults.
      }

      if (!isJsonObject(saved)) return filters;

      for (const key of keys) {
        const value = saved[key];
        const parsed = value === undefined ? undefined : codec[key]?.(value);

        if (parsed !== undefined) filters[key] = parsed;
      }

      return filters;
    },

    write(scope, filters) {
      if (!scope) return;
      const changed = keys.filter((key) => !Object.is(filters[key], defaults[key]));

      try {
        if (!changed.length) localStorage.removeItem(filterStorageKey(scope, feed));
        else {
          localStorage.setItem(
            filterStorageKey(scope, feed),
            JSON.stringify(Object.fromEntries(changed.map((key) => [key, filters[key]]))),
          );
        }
      } catch {
        // Filters still apply for this visit.
      }
    },

    clear(scope) {
      try {
        if (scope) localStorage.removeItem(filterStorageKey(scope, feed));
      } catch {
        // Nothing was saved.
      }
    },
  };
}
