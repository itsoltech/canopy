<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import CopyButton from "#lib/shared/ui/CopyButton.svelte";

  let {
    title,
    detail,
    retry,
    class: className,
  }: {
    title: string;
    detail: string;
    retry?: () => void;
    class?: ClassValue;
  } = $props();
</script>

<Alert tone="error" {title} class={className}>
  {#if detail}
    <details>
      <summary class="w-fit cursor-pointer rounded focus-ring">Show details</summary>
      <div class="flex items-start gap-2">
        <p class="min-w-0 flex-1 select-text">{detail}</p>
        <CopyButton text={detail} label="Copy details" />
      </div>
    </details>
  {/if}
  {#if retry}<Button size="sm" class="mt-2" onclick={retry}>Retry</Button>{/if}
</Alert>
