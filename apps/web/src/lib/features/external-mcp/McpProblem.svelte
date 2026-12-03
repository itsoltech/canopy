<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import CopyButton from "#lib/shared/ui/CopyButton.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";

  let {
    title,
    detail,
    children,
    class: className,
  }: { title: string; detail: string; children: Snippet; class?: ClassValue } = $props();
</script>

<Alert tone="error" {title} class={className}>
  <div class="grid gap-2">
    {@render children()}
    {#if detail}
      <Disclosure>
        {#snippet summary()}Show details{/snippet}
        <div class="flex items-start gap-2 py-2">
          <p class="min-w-0 flex-1 wrap-anywhere whitespace-pre-wrap">{detail}</p>
          <CopyButton text={detail} label="Copy error details" />
        </div>
      </Disclosure>
    {/if}
  </div>
</Alert>
