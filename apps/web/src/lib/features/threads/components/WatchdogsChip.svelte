<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { watchdogTitle, watchdogTriggerSummary } from "@canopy/domain/process-watchdog";
  import type { ClassValue } from "svelte/elements";
  import Popover from "#lib/shared/ui/Popover.svelte";
  import StatusDot from "#lib/shared/ui/StatusDot.svelte";
  import TouchTarget from "#lib/shared/ui/TouchTarget.svelte";
  import { cancelWatchdog } from "../api.ts";
  import ComposerDisclosureChevron from "./ComposerDisclosureChevron.svelte";

  /**
   * "N watching" pill above the composer (beside BackgroundTasksChip): opens a compact list of
   * active process watchdogs with their trigger condition, latest output tail, and Cancel action.
   */
  let {
    threadId,
    watchdogs,
    onupdate,
    class: className,
  }: {
    threadId: string;
    watchdogs: readonly ui.ProcessWatchdog[];
    onupdate?: (watchdog: ui.ProcessWatchdog) => void;
    class?: ClassValue;
  } = $props();

  let open = $state(false);
  let stopping = $state<ReadonlySet<string>>(new Set());
  let error = $state("");

  const label = $derived(`${watchdogs.length} watching`);

  const chipClasses =
    "relative flex items-center gap-1.5 rounded-full bg-white py-1 pr-2.5 pl-2 text-sm/5 text-zinc-700 shadow-xs ring-1 ring-zinc-950/10 focus-ring hover:bg-zinc-50 aria-expanded:bg-zinc-50 sm:text-xs/5 dark:bg-zinc-900 dark:text-zinc-300 dark:shadow-none dark:ring-white/10 dark:hover:bg-white/5 dark:aria-expanded:bg-white/5";

  async function stop(watchdog: ui.ProcessWatchdog) {
    if (stopping.has(watchdog.id)) return;
    stopping = new Set([...stopping, watchdog.id]);
    error = "";

    try {
      const updated = await cancelWatchdog(threadId, watchdog.id);

      if (updated) onupdate?.(updated);
    } catch {
      error =
        watchdog.targetKind === "command"
          ? "Could not stop the watchdog. Check the connection, then retry."
          : "Could not cancel the watchdog. Check the connection, then retry.";
    } finally {
      const next = new Set(stopping);
      next.delete(watchdog.id);
      stopping = next;
    }
  }
</script>

{#if watchdogs.length > 0}
  <Popover
    bind:open
    sheet
    label="Active process watchdogs"
    placement="top-start"
    class="w-[min(24rem,calc(100vw-1rem))] p-1.5"
  >
    {#snippet trigger(props)}
      <button type="button" class={[chipClasses, className]} {...props}>
        <StatusDot tone="emerald" active />
        <span class="tabular-nums">{label}</span>
        <ComposerDisclosureChevron expanded={props["aria-expanded"]} />
        <TouchTarget />
      </button>
    {/snippet}

    {#if error}
      <p role="alert" class="mb-1 rounded-md bg-rose-500/10 px-2 py-1 text-xs/4 text-rose-700 dark:text-rose-300">
        {error}
      </p>
    {/if}
    <ul role="list" class="flex max-h-80 flex-col gap-1 overflow-y-auto">
      {#each watchdogs as watchdog (watchdog.id)}
        {@const title = watchdogTitle(watchdog)}
        {@const triggerText = watchdogTriggerSummary(watchdog)}
        {@const busy = stopping.has(watchdog.id)}
        <li class="rounded-lg px-2 py-1.5 hover:bg-zinc-950/3 dark:hover:bg-white/5">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0 flex-1">
              <p
                class="truncate text-sm/5 font-medium text-zinc-900 sm:text-xs/5 dark:text-zinc-100"
                title={watchdog.command || title}
              >
                {title}
              </p>
              <p class="truncate text-xs/4 text-zinc-500 dark:text-zinc-400">
                {triggerText}
                {#if watchdog.maxTriggers > 1}
                  <span aria-hidden="true">·</span>
                  <span class="tabular-nums">{watchdog.triggerCount}/{watchdog.maxTriggers}</span>
                {/if}
                {#if watchdog.pid}
                  <span aria-hidden="true">·</span>
                  <span class="tabular-nums">PID {watchdog.pid}</span>
                {/if}
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onclick={() => void stop(watchdog)}
              class="shrink-0 rounded-md px-2 py-0.5 text-xs/5 font-medium text-rose-600 focus-ring hover:bg-rose-500/10 disabled:opacity-50 dark:text-rose-400"
            >
              {busy
                ? watchdog.targetKind === "command"
                  ? "Stopping…"
                  : "Cancelling…"
                : watchdog.targetKind === "command"
                  ? "Stop"
                  : "Cancel"}
            </button>
          </div>
          {#if watchdog.outputTail.trim()}
            <pre
              class="mt-1.5 max-h-24 overflow-auto rounded-md bg-zinc-950/5 px-2 py-1 font-mono text-[11px]/4 whitespace-pre-wrap text-zinc-700 dark:bg-white/6 dark:text-zinc-300">{watchdog.outputTail
                .trimEnd()
                .split("\n")
                .slice(-6)
                .join("\n")}</pre>
          {/if}
        </li>
      {/each}
    </ul>
  </Popover>
{/if}
