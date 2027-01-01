<script module lang="ts">
  import type { IconName } from "#lib/shared/ui/icons.ts";

  const states = new Map<string, { label: string; icon: IconName; color?: string }>([
    ["completed", { label: "Completed", icon: "check-circle", color: "text-emerald-600 dark:text-emerald-400" }],
    ["failed", { label: "Failed", icon: "exclamation-circle", color: "text-rose-600 dark:text-rose-400" }],
    ["running", { label: "Running", icon: "arrow-path", color: "text-blue-600 dark:text-blue-400" }],
    ["queued", { label: "Queued", icon: "clock" }],
    ["waiting", { label: "Waiting for you", icon: "clock", color: "text-amber-700 dark:text-amber-400" }],
    ["interrupted", { label: "Stopped", icon: "x-circle" }],
  ]);

  const outcomes = new Map([
    ["denied", "Declined"],
    ["approved", "Approved"],
    ["expired", "Expired"],
    ["accepted", "Accepted"],
    ["unknown", "Unconfirmed"],
  ]);

  const actionLabel = (status: string) => states.get(status)?.label ?? outcomes.get(status) ?? "Unknown status";
</script>

<script lang="ts">
  import type { bots } from "@canopy/contracts";
  import { timestampMs } from "@bufbuild/protobuf/wkt";
  import type { ClassValue } from "svelte/elements";
  import { formatDateTime, formatDuration, isoDateTime } from "#lib/shared/format.ts";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { untrack } from "svelte";

  let {
    run,
    timezone,
    expanded,
    class: className,
  }: {
    run: bots.BotRoutineRun;
    timezone: string;
    expanded: boolean;
    class?: ClassValue;
  } = $props();

  let open = $state(untrack(() => expanded));
  const runState = $derived(states.get(run.status));

  const issue = $derived(
    run.status === "completed"
      ? run.actions.find((action) => action.status === "failed" || action.status === "unknown")
      : undefined,
  );

  const at = $derived(run.startedAt ?? run.createdAt);

  const duration = $derived(
    run.finishedAt && run.startedAt ? formatDuration(timestampMs(run.finishedAt) - timestampMs(run.startedAt)) : "",
  );
</script>

<li class={className}>
  <Disclosure bind:open align="center" summaryClass="-mx-1.5 px-1.5 py-3 hover:bg-zinc-950/4 dark:hover:bg-white/5">
    {#snippet summary()}
      <span class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span class="flex min-w-0 flex-wrap items-center gap-x-2 font-medium">
          <Icon name={runState?.icon ?? "clock"} tone="inherit" class={runState?.color ?? "text-muted"} />
          {runState?.label ?? "Unknown status"}
          {#if run.followUp}<span class="font-normal text-muted">Follow-up</span>{/if}
        </span>
        {#if duration}<span class="text-muted tabular-nums">{duration}</span>{/if}
      </span>
      <time class="mt-0.5 block pl-6 text-sm/5 text-muted tabular-nums sm:text-xs/5" datetime={isoDateTime(at)}
        >{formatDateTime(at, timezone)}</time
      >
      {#if !open && (issue || run.summary)}
        <span class="mt-1 block truncate text-muted"
          >{issue ? `${issue.label} · ${actionLabel(issue.status)}` : run.summary}</span
        >
      {/if}
    {/snippet}
    <div class="grid min-w-0 gap-3 pb-4 pl-6 wrap-anywhere">
      {#if run.summary}
        <p class="whitespace-pre-wrap">{run.summary}</p>
      {:else if !run.actions.length}
        <p class="text-muted">{run.finishedAt ? "No result recorded." : "No actions yet."}</p>
      {/if}
      {#if run.actions.length}
        <ol role="list" aria-label="Actions" class="grid gap-1 border-l border-divider pl-3 text-sm/5">
          {#each run.actions as action}
            <li class="flex items-start justify-between gap-3">
              <span>{action.label}</span>
              <span
                class={[
                  "max-w-1/2 shrink-0 text-right",
                  action.status === "failed" ? "text-rose-700 dark:text-rose-400" : "text-muted",
                ]}>{actionLabel(action.status)}</span
              >
            </li>
          {/each}
        </ol>
      {/if}
    </div>
  </Disclosure>
</li>
