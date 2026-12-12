import { Schema } from "effect";
import { isEntityId } from "@canopy/domain/computers";
import type { ui } from "@canopy/contracts";
import type { ResultRef } from "./results.ts";

export const sides = ["A", "B"] as const;

export type Side = (typeof sides)[number];

const reference = Schema.Struct({
  threadId: Schema.String,
  turnId: Schema.String,
  itemId: Schema.String,
  version: Schema.String,
  boundary: Schema.optionalKey(
    Schema.Struct({ before: Schema.String, beforeItem: Schema.String, version: Schema.String }),
  ),
});

const target = Schema.Struct({ threadId: Schema.String, ref: Schema.optionalKey(reference) });
const preference = Schema.Literals(["", ...sides]);

const criterion = Schema.Struct({
  name: Schema.String,
  pick: Schema.Literals(["", ...sides, "Tie"]),
});

const review = Schema.Struct({
  id: Schema.String,
  A: target,
  B: target,
  criteria: Schema.Array(criterion),
  choice: preference,
});

export type Review = typeof review.Type;

export type Target = typeof target.Type;

export type Criterion = typeof criterion.Type;

// Keep only pointers to the two exact versions. Never serialize an Answer, a thread or evidence.
export function pointer({ threadId, turnId, itemId, version, boundary }: ResultRef): ResultRef {
  return { threadId, turnId, itemId, version, ...(boundary && { boundary }) };
}

export function sameAnswer(a: ResultRef | undefined, b: ResultRef) {
  return a?.threadId === b.threadId && a.turnId === b.turnId && a.itemId === b.itemId && a.version === b.version;
}

const decode = Schema.decodeUnknownSync(Schema.Array(review));

function validTarget({ threadId, ref }: Target) {
  return (!threadId || isEntityId(threadId)) && (!ref || (threadId && ref.threadId === threadId));
}

function valid(entry: Review) {
  return validTarget(entry.A) && validTarget(entry.B) && entry.A.threadId !== entry.B.threadId;
}

/** One tab, gateway and project. The opaque review id in history survives visits to the original thread. */
export function reviews(scope: string, projectId: string) {
  const key = `canopy:answer-comparisons:v1:${scope}:${projectId}`;

  function list() {
    try {
      return decode(JSON.parse(sessionStorage.getItem(key) ?? "[]")).filter(valid);
    } catch {
      return [];
    }
  }

  function save(entry: Review) {
    try {
      const others = list().filter((other) => other.id !== entry.id);
      sessionStorage.setItem(key, JSON.stringify([entry, ...others.slice(0, 9)]));

      return true;
    } catch {
      return false;
    }
  }

  function start(first: ui.Thread, second?: ui.Thread) {
    const previous = list().find((item) => {
      const ids = [item.A.threadId, item.B.threadId];

      return ids.includes(first.id) && (!second || ids.includes(second.id));
    });

    const current =
      previous ??
      ({
        id: crypto.randomUUID(),
        A: { threadId: first.id },
        B: { threadId: second?.id ?? "" },
        criteria: [],
        choice: "",
      } satisfies Review);

    const params = new URLSearchParams({ project: projectId, review: current.id });

    if (!save(current)) {
      // Storage disabled. Start from the selected threads and keep the review in memory.
      params.set("first", first.id);

      if (second) params.set("second", second.id);
    }

    return `/threads/compare?${params}`;
  }

  function find(id: string, first: string, second: string): Review | undefined {
    const stored = list().find((entry) => entry.id === id);

    if (stored) return stored;

    if (!isEntityId(first) || first === second || (second && !isEntityId(second))) return;

    return { id, A: { threadId: first }, B: { threadId: second }, criteria: [], choice: "" };
  }

  return { start, find, save };
}
