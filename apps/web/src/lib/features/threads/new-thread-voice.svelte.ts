import type { OnNavigate } from "$app/navigation";
import type { ThreadCreation } from "./thread-creation.svelte.ts";

// Only a fresh click requests audio. A restored form can finish creating the
// empty thread, but returning to it must never start the microphone.
let pending = $state.raw<ThreadCreation>();
let listeners: AbortController | undefined;

function cancel() {
  pending = undefined;
  listeners?.abort();
  listeners = undefined;
}

export const newThreadVoice = {
  cancel,

  waitingFor(job: ThreadCreation) {
    return pending === job;
  },

  request(job: ThreadCreation) {
    cancel();
    pending = job;
    listeners = new AbortController();
    const { signal } = listeners;
    // A slow checkout can take minutes. Leave the regular button available instead of opening the mic late.
    const timeout = setTimeout(cancel, 45_000);
    signal.addEventListener("abort", () => clearTimeout(timeout), { once: true });
    window.addEventListener("pagehide", cancel, { signal });
    document.addEventListener("visibilitychange", cancel, { signal });
    window.addEventListener("beforeinput", cancel, { signal });
  },

  navigate({ type, from, to }: OnNavigate) {
    if (!pending) return;
    const { requestId, snapshot } = pending;
    const starting = from?.route.id === "/threads/new" && to?.params?.requestId === requestId;

    const opening =
      snapshot?.threadId &&
      from?.params?.requestId === requestId &&
      to?.route.id === "/threads/[threadId]" &&
      to.params?.threadId === snapshot.threadId;

    if (type !== "goto" || !(starting || opening)) cancel();
  },

  take(threadId: string) {
    if (!pending || pending.snapshot?.threadId !== threadId) return false;
    const ready = pending.current && !document.hidden;
    cancel();

    return ready;
  },
};
