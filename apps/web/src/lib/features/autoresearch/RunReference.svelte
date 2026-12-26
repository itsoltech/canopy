<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import TextLink from "#lib/shared/ui/TextLink.svelte";
  import { runHref, type ResearchApi } from "./api.ts";

  let {
    source,
    label,
    class: className,
  }: { source: ReturnType<ResearchApi["source"]>; label: string; class?: ClassValue } = $props();
</script>

{#if source.available}
  <TextLink href={runHref(source.id)} class={className}>{label}</TextLink>
{:else}
  <span class={["text-muted", className]}>
    {label}{source.available === false ? " · Unavailable" : ""}
  </span>
{/if}
