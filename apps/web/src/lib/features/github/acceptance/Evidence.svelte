<script lang="ts">
  import type { github, Item } from "@canopy/contracts";
  import { checkLook } from "@canopy/domain/github-pr";
  import { safeHref } from "@canopy/domain/markdown";
  import type { ClassValue } from "svelte/elements";
  import ArtifactViewer from "#lib/features/threads/artifacts/ArtifactViewer.svelte";
  import { checkSource, artifactSource } from "./evidence.ts";

  let {
    threadId,
    evidence,
    preview,
    showResult = true,
    class: className,
  }: {
    threadId: string;
    evidence: github.AcceptanceCriterion["evidence"];
    preview?: Item | undefined;
    showResult?: boolean;
    class?: ClassValue;
  } = $props();

  let open = $state(false);

  const link =
    "text-left font-medium text-ink underline decoration-current/30 underline-offset-2 hover:decoration-current focus-ring";
</script>

<div class={["min-w-0 text-sm/5 wrap-anywhere text-muted sm:text-xs/5", className]}>
  {#if evidence.case === "check"}
    {@const check = evidence.value}
    {@const href = safeHref(check.url)}
    {#if href}<a {href} target="_blank" rel="noreferrer" class={link}>{check.name || check.nodeId}</a>
    {:else}<span class="font-medium text-ink">{check.name || check.nodeId}</span>{/if}
    <span title={check.nodeId}> · {checkSource(check)}</span>
    {#if showResult || !["failure", "success", "in_progress"].includes(check.state)}
      <span>({checkLook(check.state).label})</span>
    {/if}
  {:else if evidence.case === "artifact"}
    {@const source = evidence.value}
    {@const title = source.title || "Thread artifact"}
    {#if preview}
      <button type="button" class={link} onclick={() => (open = true)}>{title}</button>
      {#if open}<ArtifactViewer
          items={[preview]}
          selected={source.itemId}
          {threadId}
          onselect={() => {}}
          onclose={() => (open = false)}
        />{/if}
    {:else}
      <span>{title} · Preview unavailable</span>
    {/if}
    <span title={source.attachmentId || source.visualId}> · {artifactSource(source)}</span>
  {/if}
</div>
