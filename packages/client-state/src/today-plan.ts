import { isEntityId } from "@canopy/domain/computers";
import { num, objectsOf, parseObject, str } from "@canopy/domain/json";

export interface PlanEntry {
  readonly id: string;
  readonly done: boolean;
  readonly day: string;
}

export const maxTarget = 99;
export const planKey = (scope: string) => `canopy:daily-plan:v1:${scope}`;

export function localDay(date: Date, offset = 0): string {
  const local = new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset, 12);

  return [local.getFullYear(), local.getMonth() + 1, local.getDate()]
    .map((value) => String(value).padStart(2, "0"))
    .join("-");
}

function validTarget(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= maxTarget;
}

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(`${day}T12:00:00Z`);

  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(day);
}

export type PlanChange =
  | { action: "add" | "remove" | "defer"; id: string }
  | { action: "complete"; id: string; done: boolean }
  | { action: "move"; id: string; direction: -1 | 1 }
  | { action: "target"; value: number };

/** A single ordered list per device and gateway. Only IDs cross the storage boundary. */
export class DailyPlan {
  readonly date: string;
  readonly next: string;
  limit = 3;
  entries: PlanEntry[] = [];

  constructor(raw: string | null, now: Date) {
    this.date = localDay(now);
    this.next = localDay(now, 1);
    const saved = parseObject(raw ?? "{}");
    const limit = num(saved["limit"]);

    if (validTarget(limit)) this.limit = limit;

    const seen = new Set<string>();
    const carry: PlanEntry[] = [];

    for (const row of objectsOf(saved["entries"])) {
      const id = str(row["id"]);
      const day = str(row["day"]);
      const done = row["done"];

      if (!isEntityId(id) || seen.has(id) || !validDay(day) || (done !== true && done !== false)) continue;
      seen.add(id);

      if (day >= this.date) this.entries.push({ id, day, done });
      else if (!done) carry.push({ id, day, done });
    }

    // Explicit choices for the new day come first, even after several days away.
    carry.sort((a, b) => b.day.localeCompare(a.day));

    for (const entry of carry) this.entries.push({ ...entry, day: this.date });
    this.entries.sort((a, b) => a.day.localeCompare(b.day));
  }

  #append(id: string, day: string) {
    const after = this.entries.findIndex((entry) => entry.day > day);
    this.entries.splice(after === -1 ? this.entries.length : after, 0, { id, day, done: false });
  }

  serialize(): string {
    return JSON.stringify({ limit: this.limit, entries: this.entries });
  }

  change(change: PlanChange): void {
    if (change.action === "target") {
      if (validTarget(change.value)) this.limit = change.value;

      return;
    }

    const { id } = change;
    const index = this.entries.findIndex((entry) => entry.id === id);
    const entry = this.entries[index];

    if (change.action === "add") {
      if (!isEntityId(id) || entry?.day === this.date) return;

      if (entry) this.entries.splice(index, 1);
      this.#append(id, this.date);

      return;
    }

    if (!entry) return;

    switch (change.action) {
      case "remove":
        this.entries.splice(index, 1);
        break;
      case "complete":
        if (entry.day === this.date) this.entries[index] = { ...entry, done: change.done };
        break;
      case "defer":
        if (entry.day !== this.date) return;
        this.entries.splice(index, 1);
        this.#append(id, this.next);
        break;
      case "move": {
        const to = index + change.direction;
        const other = this.entries[to];

        if (other?.day !== entry.day) return;
        this.entries[to] = entry;
        this.entries[index] = other;
      }
    }
  }
}
