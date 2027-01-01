<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import { onDestroy } from "svelte";
  import { browserControl, localId } from "./browser-control.svelte.ts";

  let {
    threadId,
    requestId,
    purpose,
    disabled = false,
    busy = false,
    onreturned,
    ondismiss,
    onmessage,
    class: className,
  }: {
    threadId: string;
    requestId: string;
    purpose: string;
    disabled?: boolean;
    busy?: boolean;
    onreturned: () => void;
    ondismiss: () => void;
    onmessage?: (() => void) | undefined;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();
  const thread = $derived(overview.threads.get(threadId));
  const worker = $derived(thread && overview.worker(thread.workerId));
  const supported = $derived(localId(threadId) && localId(requestId) && !thread?.nodeId && !worker?.nodeId);
  const started = $derived(browserControl.acquired.has(threadId));
  let mounted = true;

  onDestroy(() => (mounted = false));

  function open() {
    browserControl.start({
      threadId,
      handoffId: requestId,
      workerName: worker?.name,
      onreturned: () => {
        if (mounted) onreturned();
      },
    });
  }
</script>

<div class={["grid min-w-0 gap-2 text-base/6 wrap-anywhere sm:text-sm/6", className]}>
  <p class="font-medium text-pretty"><bdi>{purpose}</bdi></p>
  {#if !supported}
    <p class="text-sm/5 text-muted">Open this thread on its home computer to take control.</p>
  {:else}
    <p class="text-sm/5 text-muted">
      {#if started}
        Reopen the browser to return control. Closing the preview keeps the agent’s Browser tools paused.
      {:else}
        Use only a trusted worker. Return control to answer this request. The agent may ask you to take over again for
        private forms, CAPTCHAs or payments.
      {/if}
    </p>
  {/if}
  <div class="flex flex-wrap items-center gap-2">
    {#if supported}
      <Button size="sm" variant="primary" disabled={disabled || busy} onclick={open}
        >{started ? "Reopen browser" : "Take control"}</Button
      >
      {#if !started}
        <Button size="sm" variant="ghost" {disabled} loading={busy} onclick={ondismiss}>Dismiss request</Button>
      {/if}
    {/if}
    {#if onmessage}
      <Button size="sm" variant="ghost" disabled={disabled || busy} onclick={onmessage}>Send a message</Button>
    {/if}
  </div>
</div>
