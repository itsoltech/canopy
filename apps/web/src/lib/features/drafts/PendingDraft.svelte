<script lang="ts">
  import type { WebComposerDraft } from "./state.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";

  let {
    draft,
    onretry,
    retryDisabled = false,
  }: { draft: WebComposerDraft; onretry?: () => void; retryDisabled?: boolean } = $props();

  const ready = $derived(!draft.reconciling && draft.deliveryChecked);
</script>

{#if (draft.pendingSend || draft.pendingForm) && !draft.preparing && (ready || (draft.pendingSend && onretry))}
  <div class="flex min-w-0 flex-wrap items-center justify-between gap-2 text-sm/5 text-zinc-500 dark:text-zinc-400">
    <p class="min-w-0 flex-auto basis-48" role="status">
      {ready
        ? "The previous message may have been sent. Editing starts a new message."
        : "Checking whether your message was sent…"}
    </p>
    {#if ready}
      <div class="flex flex-wrap gap-1">
        {#if draft.pendingSend && onretry}
          <Button size="sm" variant="ghost" disabled={retryDisabled} onclick={onretry}>Retry sending</Button>
        {/if}
        <Button size="sm" variant="ghost" onclick={() => draft.cancelSend(true, true)}>Edit draft</Button>
        <Button
          size="sm"
          variant="ghost"
          onclick={() => {
            draft.cancelSend(true, true);
            draft.clear();
          }}>Discard draft</Button
        >
      </div>
    {/if}
  </div>
{/if}
{#if draft.error}<Alert tone="error">{draft.error}</Alert>{/if}
