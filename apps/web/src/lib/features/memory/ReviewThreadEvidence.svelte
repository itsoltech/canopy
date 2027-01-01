<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import type { ui } from "@canopy/contracts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { formatEnglishDateTime, isoDateTime } from "#lib/shared/format.ts";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import Button from "#lib/shared/ui/Button.svelte";

  let {
    evidence,
    disabled,
    onopen,
    class: className,
  }: {
    evidence: ui.MemoryThreadEvidence;
    disabled: boolean;
    onopen: () => void;
    class?: ClassValue;
  } = $props();

  const settings = useSettings();
  const titleId = $props.id();

  const authors = new Map([
    ["owner", "You"],
    ["agent", "Agent"],
    ["subagent", "Subagent"],
  ]);
</script>

<div class={["grid min-w-0 grid-cols-1 gap-1.5 wrap-anywhere", className]}>
  <div>
    <div class="flex flex-wrap items-center gap-2">
      <h3 class="font-medium">Thread message</h3>
      {#if evidence.archived}<Badge compact>Archived</Badge>{/if}
    </div>
    <p id={titleId} class="text-base/6 font-medium select-text sm:text-sm/6">{evidence.title || "Untitled thread"}</p>
    <div class="flex flex-wrap gap-x-2 text-sm/5 text-muted">
      <span>{authors.get(evidence.author) ?? evidence.author}</span>
      {#if evidence.occurredAt}
        <time datetime={isoDateTime(evidence.occurredAt)}>{formatEnglishDateTime(evidence.occurredAt)}</time>
      {/if}
    </div>
  </div>
  <blockquote class="border-l-2 border-divider pl-3 text-base/6 whitespace-pre-wrap select-text sm:text-sm/6">
    {evidence.excerpt}
  </blockquote>
  {#if settings.moduleEnabled("threads")}
    <Button size="sm" class="justify-self-start" {disabled} aria-describedby={titleId} onclick={onopen}
      >Open message</Button
    >
  {:else}
    <p class="text-sm/5 text-muted">Turn on Threads to open this message.</p>
  {/if}
</div>
