<script lang="ts">
  import { InteractionKind, ui } from "@canopy/contracts";
  import { onMount } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import BrowserRequest from "#lib/features/preview/BrowserRequest.svelte";
  import { browserQuestion } from "#lib/features/preview/browser-control.svelte.ts";
  import { answerInteraction } from "#lib/features/threads/api.ts";
  import { requestJson } from "#lib/shared/http.ts";
  import { decode } from "#lib/shared/wire.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import ChatCard from "./ChatCard.svelte";

  let {
    threadId,
    requestId,
    purpose,
    class: className,
  }: {
    threadId: string;
    requestId: string;
    purpose: string;
    class?: ClassValue;
  } = $props();

  const id = $props.id();
  let status = $state("Checking request…");
  let busy = $state(false);
  let error = $state("");
  let read: AbortController | undefined;

  function finish(message: string) {
    read?.abort();
    status = message;
    error = "";
  }

  // Bot activity outlives the question. Check the owning thread before offering a decision.
  async function refresh() {
    if (busy) return;

    read?.abort();
    const controller = new AbortController();
    read = controller;
    const { signal } = controller;

    try {
      const body = await requestJson(
        "GET",
        `/api/threads/${encodeURIComponent(threadId)}/requests`,
        undefined,
        12000,
        signal,
      );

      if (signal.aborted) return;
      const snapshot = decode(ui.ThreadSnapshotSchema, body);

      const pending = snapshot.interactions.some(
        (item) =>
          item.requestId === requestId &&
          item.threadId === threadId &&
          item.kind === InteractionKind.QUESTION &&
          item.status === "pending" &&
          item.asynchronous &&
          item.toolName === "ask_user" &&
          item.routedTo === "human" &&
          browserQuestion(item.requestJson),
      );

      error = "";
      status = pending ? "" : "Request closed";
    } catch {
      if (!signal.aborted) error = "Canopy couldn’t check this request. Check the connection and try again.";
    }
  }

  async function dismiss() {
    read?.abort();
    busy = true;

    try {
      await answerInteraction(requestId, { cancelled: true });
      finish("Request dismissed");
    } catch {
      error = "Canopy couldn’t dismiss this request. Check its status before trying again.";
    } finally {
      busy = false;
    }
  }

  onMount(() => {
    const sync = () => void refresh();
    sync();
    window.addEventListener("focus", sync);

    return () => {
      read?.abort();
      window.removeEventListener("focus", sync);
    };
  });
</script>

<ChatCard labelledby={id} class={["grid min-w-0 gap-2 px-4 py-3 text-base/6 wrap-anywhere sm:text-sm/6", className]}>
  <h3 {id} class="font-semibold">Browser control</h3>
  {#if status || error}
    <p><bdi>{purpose}</bdi></p>
    {#if error}
      <div class="flex flex-wrap items-center gap-2">
        <p role="alert" class="text-sm/5">{error}</p>
        <Button size="sm" onclick={() => void refresh()}>Refresh</Button>
      </div>
    {:else}
      <p role="status" class="text-sm/5 text-muted">{status}</p>
    {/if}
  {:else}
    <BrowserRequest
      {threadId}
      {requestId}
      {purpose}
      {busy}
      ondismiss={() => void dismiss()}
      onreturned={() => finish("Control returned")}
    />
  {/if}
</ChatCard>
