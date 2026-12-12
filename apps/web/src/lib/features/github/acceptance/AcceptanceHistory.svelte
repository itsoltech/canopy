<script lang="ts">
  import type { github } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import { formatDateTime } from "#lib/shared/format.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import CriterionRow from "./CriterionRow.svelte";
  import type { EvidenceOption } from "./evidence.ts";

  let {
    threadId,
    history,
    sources,
    more,
    busy,
    onmore,
    class: className,
  }: {
    threadId: string;
    history: github.AcceptanceRevision[];
    sources: Map<string, EvidenceOption>;
    more: boolean;
    busy: boolean;
    onmore: () => void;
    class?: ClassValue;
  } = $props();
</script>

<Disclosure class={["border-t border-divider py-3 text-sm/5 sm:text-xs/5", className]}>
  {#snippet summary()}<span class="font-medium">Acceptance history</span>{/snippet}
  <div class="grid min-w-0 gap-2 pt-2">
    {#each history as version (version.revision)}
      {@const decision = version.decision}
      <Disclosure class="min-w-0 text-muted">
        {#snippet summary()}
          <span class="wrap-anywhere">
            <code title={version.headSha}>{version.headSha.slice(0, 8)}</code>
            {#if decision.case === "accepted"}
              · Accepted
            {:else if decision.case === "returned"}
              · Returned for changes
            {:else}
              · Revision {version.revision.toString()}{/if}
            {#if version.recordedAt}
              · {formatDateTime(version.recordedAt)}{/if}
          </span>
        {/snippet}
        {#if version.criteria.length}
          <ul class="ml-1 divide-y divide-divider border-l border-divider pl-3">
            {#each version.criteria as item (item.id)}
              <CriterionRow
                {item}
                headSha={version.headSha}
                {threadId}
                {sources}
                returned={decision.case === "returned" && decision.value.criterionIds.includes(item.id)}
              />
            {/each}
          </ul>
        {:else}<p class="py-2">No criteria</p>{/if}
      </Disclosure>
    {/each}
    {#if more}<Button size="sm" variant="ghost" disabled={busy} onclick={onmore}>Show earlier revisions</Button>{/if}
  </div>
</Disclosure>
