import type { ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { useSharedQuery } from "../../state/queries";
import { useSession } from "../../state/session";

export const MEMORY_HABITS = "GetMemoryHabits";

export const evidenceLabel = (count: number) => `${count.toLocaleString()} ${count === 1 ? "example" : "examples"}`;

export const noteActions = {
  update: "Update note",
  shorten: "Shorten note",
  clarify: "Clarify note",
  delete: "Delete note",
};

export type NoteSuggestion = ui.MemoryNoteSuggestion & { note: ui.MemoryNote; action: keyof typeof noteActions };

export type MemorySuggestion =
  | { kind: "habit"; suggestion: ui.MemoryHabitSuggestion }
  | { kind: "note"; suggestion: NoteSuggestion };

export function reviewableNotes(data: ui.MemoryHabitsSnapshot | null | undefined) {
  if (!data?.noteReview) return [];

  return data.noteSuggestions.filter(
    (item): item is NoteSuggestion => !!item.note && Object.hasOwn(noteActions, item.action),
  );
}

export function usesNote(suggestion: ui.MemoryNoteSuggestion, note: ui.MemoryNote) {
  return [suggestion.note, suggestion.evidence].some(
    (source) => source?.id === note.id && source.revision === note.revision,
  );
}

/** Navigation, live notices and Memory share the same snapshot and in-flight request. */
export function useMemoryHabits(enabled = true) {
  const { client, active, online } = useSession();

  return useSharedQuery(
    MEMORY_HABITS,
    async (signal) => {
      if (!client) return null;

      try {
        return await client.api.getMemoryHabits({}, { signal });
      } catch (cause) {
        if (ConnectError.from(cause).code === Code.Unimplemented) return null;
        throw cause;
      }
    },
    Boolean(client) && active && online && enabled,
    30_000,
  );
}

export function usePendingHabitReviews() {
  const { data } = useMemoryHabits();

  return (data?.suggestions.length ?? 0) + reviewableNotes(data).length;
}

export const habitSuggestionLabel = (count: number) =>
  `${count.toLocaleString()} memory ${count === 1 ? "suggestion" : "suggestions"}`;
