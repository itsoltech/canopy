<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Badge from "#lib/shared/ui/Badge.svelte";

  let { message = false, class: className }: { message?: boolean; class?: ClassValue } = $props();
</script>

<Badge compact class={className}>
  {#if message}Via MCP{:else}<span class="sr-only">Started via </span>MCP{/if}
</Badge>
