<script lang="ts">
  import type { ResearchTrial } from "@canopy/domain/autoresearch";
  import type { ClassValue } from "svelte/elements";
  import ExternalLink from "#lib/shared/ui/ExternalLink.svelte";
  import Markdown from "#lib/shared/ui/markdown/Markdown.svelte";

  let { trial, measured, class: className }: { trial: ResearchTrial; measured: boolean; class?: ClassValue } = $props();
</script>

{#if trial.evidence || trial.analysis || trial.sources.length || trial.review}
  <div class={["grid min-w-0 grid-cols-1 gap-4", className]}>
    {#if trial.evidence}
      <section class="grid grid-cols-1 gap-1">
        <h3 class="font-medium">{measured ? "Evidence" : "Reviewer’s evidence"}</h3>
        <Markdown text={trial.evidence} />
      </section>
    {/if}
    {#if trial.analysis}
      <section class="grid grid-cols-1 gap-1">
        <h3 class="font-medium">Analysis</h3>
        <Markdown text={trial.analysis} />
      </section>
    {/if}
    {#if trial.review}
      <section class="grid grid-cols-1 gap-1">
        <h3 class="font-medium">Review</h3>
        <Markdown text={trial.review} />
      </section>
    {/if}
    {#if trial.sources.length}
      <section class="grid grid-cols-1 gap-1">
        <h3 class="font-medium">Sources</h3>
        <ol class="grid list-decimal gap-2 pl-5 text-sm/5 wrap-anywhere">
          {#each trial.sources as source}
            <li><ExternalLink href={source}>{source}</ExternalLink></li>
          {/each}
        </ol>
      </section>
    {/if}
  </div>
{/if}
