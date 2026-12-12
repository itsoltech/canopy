<script lang="ts">
  import { github } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import TaskMark from "#lib/features/threads/tasks/TaskMark.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { formatDateTime } from "#lib/shared/format.ts";
  import Evidence from "./Evidence.svelte";
  import { evidencePreview, stateLook, type EvidenceOption } from "./evidence.ts";

  let {
    threadId,
    item,
    headSha,
    sources,
    returned,
    onedit,
    disabled,
    class: className,
  }: {
    threadId: string;
    item: github.AcceptanceCriterion;
    headSha: string;
    sources: Map<string, EvidenceOption>;
    returned: boolean;
    onedit?: () => void;
    disabled?: boolean;
    class?: ClassValue;
  } = $props();

  const State = github.AcceptanceState;
  const look = $derived(stateLook(item.state));

  const status = $derived(
    item.state === State.CONFIRMED ? "completed" : item.state === State.IN_PROGRESS ? "in_progress" : "pending",
  );
</script>

<li class={["flex min-w-0 items-start gap-2 py-3", className]}>
  <div class="grid min-w-0 flex-1 items-baseline gap-x-3 gap-y-1 @md:grid-cols-[minmax(0,1fr)_auto]">
    <p class="text-base/5 font-medium wrap-anywhere text-ink sm:text-sm/5">{item.requirement}</p>
    <div class={["flex items-center gap-1.5 text-sm/5 font-medium sm:text-xs/5", look.tone]}>
      <span aria-hidden="true" class="flex size-4 shrink-0">
        {#if item.state === State.FAILED}<Icon name="x-circle" tone="inherit" />
        {:else if item.state === State.OUTDATED}<Icon name="clock" tone="inherit" />
        {:else}<TaskMark {status} live={!!onedit} />{/if}
      </span>
      {look.label}
    </div>
    {#if item.evidence.case}
      <Evidence
        {threadId}
        evidence={item.evidence}
        preview={evidencePreview(sources, item.evidence)}
        showResult={item.state === State.OUTDATED || item.state === State.MISSING}
        class="col-span-full"
      />
    {/if}
    {#if item.headSha && (item.headSha !== headSha || item.evidence.case === "artifact")}
      <p class="col-span-full text-sm/5 wrap-anywhere text-muted sm:text-xs/5">
        {item.evidence.case === "artifact" ? "You verified" : "Checked at"}
        <code class="select-text" title={item.headSha}>{item.headSha.slice(0, 8)}</code>
        {#if item.evidence.case === "artifact" && item.linkedAt}
          on {formatDateTime(item.linkedAt)}{/if}
      </p>
    {/if}
    {#if returned}<p class="col-span-full text-sm/5 text-muted sm:text-xs/5">Returned for changes</p>{/if}
  </div>
  {#if onedit}
    <IconButton
      size="sm"
      label={`Edit criterion “${item.requirement}”`}
      icon="pencil-square"
      disabled={!!disabled}
      onclick={onedit}
    />
  {/if}
</li>
