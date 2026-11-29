<script lang="ts">
  import { safeFailureDetail } from "@canopy/domain/failures";
  import CopyButton from "#lib/shared/ui/CopyButton.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import { expand } from "#lib/shared/ui/motion.ts";

  let { message, detail, visible }: { message: string; detail: string | undefined; visible?: boolean } = $props();

  const text = $derived(detail && safeFailureDetail(detail));
</script>

{#if visible ?? !!text}
  <div class="min-w-0 text-sm/5" transition:expand={{ instantReduced: true }}>
    <p role="alert" class="text-rose-700 dark:text-rose-400">{message}</p>
    {#if text}
      <Disclosure summaryClass="text-muted">
        {#snippet summary()}Show details{/snippet}
        <div class="flex min-w-0 items-start gap-2 py-1">
          <p class="break-anywhere min-w-0 flex-1 whitespace-pre-wrap select-text">{text}</p>
          <CopyButton {text} label="Copy error details" />
        </div>
      </Disclosure>
    {/if}
  </div>
{/if}
