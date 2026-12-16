<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { linkLabel, runNote, runStatus, stepTarget, stepTitle } from "@canopy/domain/automation-runs";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { openProjectMessage } from "#lib/features/threads/project-message-jump.svelte.ts";

  let {
    item,
    problem,
    class: className,
  }: {
    item: ui.Automation;
    problem: string;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();
  const settings = useSettings();
  const threadsOn = $derived(settings.moduleEnabled("threads"));

  function tone(status: string) {
    if (status === "Failed") return "text-rose-700 dark:text-rose-400";

    if (["Needs approval", "Needs input", "Partially completed"].includes(status))
      return "text-amber-800 dark:text-amber-400";

    return "";
  }
</script>

{#snippet threadLink(id: string, step?: ui.AutomationRunStep)}
  {@const thread = overview.threads.get(id)}
  {@const target = step && stepTarget(step)}
  {@const title = thread?.title || ""}
  {#if threadsOn && !thread?.deletedAt}
    <a
      title={title || undefined}
      class="line-clamp-2 w-fit rounded text-brand-700 underline focus-ring hover:no-underline dark:text-brand-400"
      href="/threads/{id}"
      onclick={(event) => {
        if (!target || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
        event.preventDefault();
        void openProjectMessage(target);
      }}>{step ? linkLabel(step, title) : title || "Open thread"}</a
    >
  {/if}
{/snippet}

<div class={["grid min-w-0 grid-cols-1 gap-2 text-sm/5 wrap-anywhere", className]}>
  {#if problem}<p class={tone("Failed")}>{problem}</p>{/if}
  {#if item.enabled && item.status}<p>{item.status}</p>{/if}
  {#if item.nextRunAt}<p>Next check · {new Date(item.nextRunAt).toLocaleString()}</p>{/if}
  {#if !item.runs.length}<p class="text-muted">No runs yet.</p>{/if}
  {#if !threadsOn && item.runs.length}<p>Turn on Threads to open results.</p>{/if}
  <ul role="list" class="divide-y divide-zinc-950/10 dark:divide-white/10">
    {#each item.runs as run (run.id)}
      {@const status = runStatus(run)}
      {@const note = runNote(run)}
      <li class="grid grid-cols-1 gap-2 py-3 first:pt-0">
        <div>
          <p class="font-medium"><span class={tone(status)}>{status}</span> · {run.event}</p>
          <p class="text-muted">{new Date(run.startedAt).toLocaleString()}</p>
        </div>
        {#if note}<p>{note}</p>{/if}
        {#each run.steps as step}
          <div class="grid grid-cols-1 gap-1">
            <p class={tone(step.status)}>{stepTitle(step, run.steps.length === 1)}</p>
            {#if step.detail && (!step.itemId || (threadsOn && !overview.threads.get(step.threadId)?.deletedAt))}
              <p class="text-muted">{step.detail}</p>
            {/if}
            {#if step.threadId}{@render threadLink(step.threadId, step)}{/if}
          </div>
        {:else}
          {#if run.detail}<p>{run.detail}</p>{/if}
          {#each run.threadIds as id (id)}{@render threadLink(id)}{/each}
        {/each}
      </li>
    {/each}
  </ul>
</div>
