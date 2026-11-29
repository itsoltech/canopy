<script lang="ts">
  let { text }: { text: string } = $props();

  const lines = $derived(text.split("\n"));
</script>

<!-- Keep earlier lines mounted and leave the original whitespace in the flow. -->
{#each lines as line, index (index)}{#if index > 0}{"\n"}{/if}{#if line}<span class="t-stream-prose-line">{line}</span
    >{/if}{/each}
