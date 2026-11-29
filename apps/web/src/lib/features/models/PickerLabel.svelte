<script lang="ts">
  let { label, compact }: { label: string; compact?: string | undefined } = $props();
</script>

{#if compact && compact !== label}
  <span class="@max-[22rem]/model-controls:hidden">{label}</span><span class="@min-[22rem]/model-controls:hidden"
    >{compact}</span
  >
{:else}
  {label}
{/if}
