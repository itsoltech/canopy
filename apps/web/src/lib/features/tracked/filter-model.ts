/**
 * A filter the strip offers in one press. It sets one dimension or several (`set`); chips that set the same key
 * exclude each other, chips of different keys combine.
 */
export interface QuickFilter<Filters> {
  id: string;
  /** The chip's text and its accessible name. */
  label: string;
  /** Extra context for the tooltip, only when the label needs it. */
  hint?: string | undefined;
  set: Partial<Filters>;
}

/** A filter that is on and that no quick chip shows: a chip with its value and a remove button. */
export interface ActiveFilter<Filters> {
  id: string;
  /** The value, as the menu names it (`Merged`, a project's name). */
  label: string;
  /** The dimensions it puts back to their defaults when removed. */
  keys: readonly (keyof Filters)[];
}

/** How a list filters: its defaults, what the strip offers and how it names what else is on. */
export interface FilterModel<Filters> {
  defaults: Filters;
  /** Keys that are no filter dimension: the search text. They are neither counted nor cleared. */
  ignored: readonly (keyof Filters)[];
  quick: readonly QuickFilter<Filters>[];
  /** The values that are on, one entry per dimension that differs from its default. */
  active: (filters: Filters) => readonly ActiveFilter<Filters>[];
}

/** The dimensions that differ from their defaults, once each; ignored keys never count. */
export function changedKeys<Filters extends object>(
  filters: Filters,
  model: Pick<FilterModel<Filters>, "defaults" | "ignored">,
): (keyof Filters)[] {
  const keys: (keyof Filters)[] = [];

  for (const key in model.defaults) {
    if (!model.ignored.includes(key) && !Object.is(filters[key], model.defaults[key])) keys.push(key);
  }

  return keys;
}

/** How many filter dimensions are on: the number on the filter button. */
export const countActive = <Filters extends object>(
  filters: Filters,
  model: Pick<FilterModel<Filters>, "defaults" | "ignored">,
): number => changedKeys(filters, model).length;

/** Whether every value a quick chip sets is the current one. */
export function quickPressed<Filters extends object>(filters: Filters, quick: QuickFilter<Filters>): boolean {
  let any = false;

  for (const key in quick.set) {
    if (!Object.is(quick.set[key], filters[key])) return false;
    any = true;
  }

  return any;
}

/** The change a press on a quick chip makes: its values, or their defaults when it is already pressed. */
export function pressQuick<Filters extends object>(
  filters: Filters,
  quick: QuickFilter<Filters>,
  defaults: Filters,
): Partial<Filters> {
  return quickPressed(filters, quick) ? pick(defaults, keysOf(quick.set)) : quick.set;
}

/** The filters that are on and that no pressed quick chip already shows: the strip's removable chips. */
export function removableFilters<Filters extends object>(
  filters: Filters,
  model: FilterModel<Filters>,
): readonly ActiveFilter<Filters>[] {
  const shown = new Set<keyof Filters>();

  for (const quick of model.quick) {
    if (quickPressed(filters, quick)) for (const key of keysOf(quick.set)) shown.add(key);
  }

  return model.active(filters).filter((entry) => !entry.keys.every((key) => shown.has(key)));
}

/** The change that removes one active filter, or every filter (`keys` omitted); ignored keys stay. */
export function clearFilters<Filters extends object>(
  model: Pick<FilterModel<Filters>, "defaults" | "ignored">,
  keys?: readonly (keyof Filters)[],
): Partial<Filters> {
  return pick(
    model.defaults,
    (keys ?? keysOf(model.defaults)).filter((key) => !model.ignored.includes(key)),
  );
}

function keysOf<Filters extends object>(value: Partial<Filters>): (keyof Filters)[] {
  const keys: (keyof Filters)[] = [];

  for (const key in value) keys.push(key);

  return keys;
}

function pick<Filters extends object>(from: Filters, keys: readonly (keyof Filters)[]): Partial<Filters> {
  const picked: Partial<Filters> = {};

  for (const key of keys) picked[key] = from[key];

  return picked;
}

/** `Filter pull requests (2 filters on)`: the filter button's name and tooltip. */
export const filterButtonLabel = (label: string, count: number): string =>
  count ? `${label} (${count} ${count === 1 ? "filter" : "filters"} on)` : label;
