import { goto } from "$app/navigation";
import { page } from "$app/state";
import type { ui } from "@canopy/contracts";
import { untrack } from "svelte";
import { toast } from "#lib/shared/ui/toast.svelte.ts";
import type { ThreadState } from "./thread-state.svelte.ts";

export type MessageTarget = Pick<ui.ProjectMessageMatch, "threadId" | "sourceThreadId" | "turnId" | "itemId">;

type Origin = "search" | "comparison";

// Keep the query, excerpt and opaque item IDs out of URLs, history and persistent storage.
let pending = $state.raw<MessageTarget & { origin: Origin }>();
let sequence = 0;

function unavailable(origin: Origin) {
  const message =
    origin === "comparison"
      ? "Could not open this item. Return to the comparison and check the answer."
      : "Could not open this message. Search again to see the latest results.";

  toast(message, { tone: "error" });
}

export async function openProjectMessage(
  { threadId, sourceThreadId, turnId, itemId }: MessageTarget,
  origin: Origin = "search",
) {
  const request = ++sequence;
  pending = undefined;

  try {
    await goto(`/threads/${encodeURIComponent(threadId)}`);

    if (request !== sequence || page.params.threadId !== threadId) return;
    pending = { threadId, sourceThreadId, turnId, itemId, origin };
  } catch {
    if (request === sequence) unavailable(origin);
  }
}

/** Wait for the live watch and the virtual feed's initial scroll. Cached rows can predate a rewind. */
export function watchProjectMessage(
  view: () => ThreadState,
  showThread: () => void,
  reveal: (id: string, target: MessageTarget) => Promise<boolean>,
) {
  let positioned = $state.raw<ThreadState>();

  $effect(() => {
    const target = pending;

    if (!target) return;

    if (page.params.threadId !== target.threadId) {
      pending = undefined;

      return;
    }

    untrack(showThread);
    const current = view();

    if (current.connection === "error") {
      pending = undefined;
      unavailable(target.origin);

      return;
    }

    if (current.connection !== "live" || !current.loaded || positioned !== current) return;
    pending = undefined;
    const request = sequence;
    untrack(() => {
      void reveal(target.itemId, target)
        .catch(() => false)
        .then((found) => {
          if (!found && request === sequence && page.params.threadId === target.threadId) unavailable(target.origin);
        });
    });
  });

  $effect(() => {
    const id = page.params.threadId;

    return () => {
      if (pending?.threadId === id) pending = undefined;
    };
  });

  return () => (positioned = view());
}
