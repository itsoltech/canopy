<script lang="ts">
  // Indices are positions in the original text. Group consecutive matches in a single mark.
  let { text, indices }: { text: string; indices: readonly number[] } = $props();

  const parts = $derived.by(() => {
    const marked = new Set(indices);
    const out: { text: string; marked: boolean }[] = [];

    for (let i = 0; i < text.length; i++) {
      const on = marked.has(i);
      const last = out.at(-1);

      if (last && last.marked === on) last.text += text[i];
      else out.push({ text: text[i]!, marked: on });
    }

    return out;
  });
</script>

{#if indices.length}
  <!-- Accessible names can lose spaces between adjacent marks. Expose the unsplit title once. -->
  <span class="sr-only select-none">{text}</span><span aria-hidden="true"
    >{#each parts as part, index (index)}{#if part.marked}<mark
          class="bg-transparent font-medium text-brand-600 dark:text-brand-400">{part.text}</mark
        >{:else}{part.text}{/if}{/each}</span
  >
{:else}
  {text}
{/if}
