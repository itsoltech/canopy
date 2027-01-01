<script lang="ts">
  import { briefLine } from "#lib/features/playful/aside.svelte.ts";
  import PlayfulQuote from "#lib/features/playful/PlayfulQuote.svelte";
  import { groupContext } from "@canopy/client-state/playful";
  import type { ClassValue } from "svelte/elements";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import ProviderIcon from "#lib/features/models/ProviderIcon.svelte";
  import { subagentPresence } from "./subagent-motion.ts";
  import { providerKeyOf } from "../providers.ts";
  import ComposerPanelHeader from "../components/ComposerPanelHeader.svelte";
  import ComposerPanelBody from "../components/ComposerPanelBody.svelte";
  import SubagentRow from "./SubagentRow.svelte";
  import { subagentSummary, type Subagent } from "./subagents.ts";
  import { slugName } from "#lib/features/agent-roles/roles.ts";

  /**
   * A thread's subagents, attached above the composer like the queue (and stacked above it): one line that sums
   * active work ("2 subagents working · 1 needs you") with its providers, opening into a row per subagent
   * (accordion, motion.css `t-acc-panel`). Live from the thread index; `class` sets the overlap with what is below.
   */
  let {
    subagents,
    embedded = false,
    compact = false,
    class: className,
  }: { subagents: readonly Subagent[]; embedded?: boolean; compact?: boolean; class?: ClassValue } = $props();

  const id = $props.id();
  let open = $state(false);

  // The compact composer keeps its fold: the list opens on its own there. Opened that way, it stays
  // open once the composer opens too.
  let peek = $state(false);
  const expanded = $derived(compact ? peek : open);

  $effect.pre(() => {
    if (compact || !peek) return;

    open = true;
    peek = false;
  });

  const group = $derived(compact ? undefined : groupContext(subagents));
  const aside = briefLine(() => group);
  const quote = $derived(aside());
  const summary = $derived(subagentSummary(subagents));

  const providers = $derived([
    ...new Set(subagents.map((s) => providerKeyOf(s.thread.provider)).filter((p) => p !== undefined)),
  ]);
</script>

<section
  data-subagents-panel
  data-keeps-compact
  aria-labelledby="{id}-summary"
  class={[!embedded && "rounded-t-2xl bg-white ring-1 ring-zinc-950/10 dark:bg-zinc-950 dark:ring-white/10", className]}
>
  <ComposerPanelHeader
    {expanded}
    controls="{id}-list"
    onclick={(wasExpanded) => {
      if (compact) peek = !wasExpanded;
      else open = !wasExpanded;
    }}
  >
    <Icon name="sparkles" size="sm" class="text-violet-500 dark:text-violet-400" />
    <span class="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:gap-3">
      <span
        id="{id}-summary"
        class="max-w-full truncate text-zinc-700 tabular-nums sm:shrink-0 dark:text-zinc-300"
        aria-live="polite"
      >
        {summary}
      </span>
      {#if quote}
        <span aria-hidden="true" class="min-w-0">
          <PlayfulQuote kind={group === "parallel" ? "parallel" : "subagents"} text={quote} />
        </span>
      {/if}
    </span>
    <span class="flex shrink-0 items-center gap-1" aria-hidden="true">
      {#each providers as provider (provider)}<ProviderIcon {provider} size="sm" class="opacity-70" />{/each}
    </span>
  </ComposerPanelHeader>
  <ComposerPanelBody id="{id}-list" open={expanded}>
    <ul role="list" class="grid py-1">
      {#each subagents as subagent (subagent.thread.id)}
        <li data-subagent-row class="t-rise" out:subagentPresence>
          <SubagentRow {subagent} role={subagent.thread.agentRole ? slugName(subagent.thread.agentRole) : undefined} />
        </li>
      {/each}
    </ul>
  </ComposerPanelBody>
</section>
