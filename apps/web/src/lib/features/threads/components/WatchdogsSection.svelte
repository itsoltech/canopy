<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { watchdogStatusLabel, watchdogTitle, watchdogTriggerSummary } from "@canopy/domain/process-watchdog";
  import type { ClassValue } from "svelte/elements";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import StatusDot from "#lib/shared/ui/StatusDot.svelte";
  import { cancelWatchdog } from "../api.ts";

  let {
    threadId,
    watchdogs,
    disabled = false,
    onupdate,
    class: className,
  }: {
    threadId: string;
    watchdogs: readonly ui.ProcessWatchdog[];
    disabled?: boolean;
    onupdate?: (watchdog: ui.ProcessWatchdog) => void;
    class?: ClassValue;
  } = $props();

  let expandedId = $state<string | undefined>(undefined);
  let showAll = $state(false);
  let stopping = $state<ReadonlySet<string>>(new Set());
  let error = $state("");
  const id = $props.id();

  const shown = $derived.by(() => {
    if (showAll) return watchdogs;
    const active = watchdogs.filter((w) => w.status === "active");
    const recent = watchdogs.filter((w) => w.status !== "active").slice(0, Math.max(0, 3 - active.length));

    return [...active, ...recent];
  });

  async function stop(watchdog: ui.ProcessWatchdog) {
    if (disabled || stopping.has(watchdog.id)) return;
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
  <section aria-labelledby={id} class={["grid min-w-0 grid-cols-1 px-1.5 py-1", className]}>
    <h2 {id} class="px-2 py-0.5 text-sm/5 text-zinc-500 sm:text-xs/5 dark:text-zinc-400">Watchdogs</h2>
    {#if error}
      <p role="alert" class="mx-2 my-1 rounded-md bg-rose-500/10 px-2 py-1 text-xs/4 text-rose-700 dark:text-rose-300">
        {error}
      </p>
    {/if}
    <ul role="list" class="grid min-w-0 gap-0.5">
      {#each shown as watchdog (watchdog.id)}
        {@const title = watchdogTitle(watchdog)}
        {@const active = watchdog.status === "active"}
        {@const open = expandedId === watchdog.id}
        {@const busy = stopping.has(watchdog.id)}
        <li class="min-w-0 rounded-lg hover:bg-zinc-950/3 dark:hover:bg-white/5">
          <div class="flex min-w-0 items-center gap-1.5 px-2 py-1">
            <button
              type="button"
              class="flex min-w-0 flex-1 items-center gap-2 text-left focus-ring"
              aria-expanded={open}
              onclick={() => (expandedId = open ? undefined : watchdog.id)}
            >
              {#if active}
                <StatusDot tone="emerald" active />
              {:else}
                <Icon
                  name={watchdog.status === "failed" ? "exclamation-circle" : "eye-slash"}
                  class="size-3.5 shrink-0 text-zinc-400 dark:text-zinc-500"
                />
              {/if}
              <span class="min-w-0 flex-1">
                <span
                  class="block truncate text-sm/5 text-zinc-900 sm:text-xs/5 dark:text-zinc-100"
                  title={watchdog.command || title}
                >
                  {title}
                </span>
                <span class="block truncate text-xs/4 text-zinc-500 dark:text-zinc-400">
                  {watchdogTriggerSummary(watchdog)}
                  {#if !active}
                    <span aria-hidden="true">·</span>
                    <span>{watchdogStatusLabel(watchdog)}</span>
                  {:else if watchdog.maxTriggers > 1}
                    <span aria-hidden="true">·</span>
                    <span class="tabular-nums">{watchdog.triggerCount}/{watchdog.maxTriggers}</span>
                  {/if}
                </span>
              </span>
            </button>
            {#if active}
              <button
                type="button"
                disabled={disabled || busy}
                onclick={() => void stop(watchdog)}
                class="shrink-0 rounded-md px-1.5 py-0.5 text-xs/5 font-medium text-rose-600 focus-ring hover:bg-rose-500/10 disabled:opacity-50 dark:text-rose-400"
              >
                {busy
                  ? watchdog.targetKind === "command"
                    ? "Stopping…"
                    : "Cancelling…"
                  : watchdog.targetKind === "command"
                    ? "Stop"
                    : "Cancel"}
              </button>
            {/if}
          </div>
          {#if open}
            <div
              class="border-t border-zinc-950/5 px-2 pt-1.5 pb-2 text-xs/4 text-zinc-600 dark:border-white/8 dark:text-zinc-400"
            >
              {#if watchdog.command}
                <p class="mb-1 font-mono text-[11px]/4 break-words text-zinc-700 dark:text-zinc-300">
                  {watchdog.command}
                </p>
              {/if}
              {#if watchdog.lastMatchedLine}
                <p class="mb-1">
                  <span class="text-zinc-500">Matched:</span>
                  <code class="ml-1 rounded bg-zinc-950/5 px-1 py-0.5 dark:bg-white/8">{watchdog.lastMatchedLine}</code>
                </p>
              {/if}
              {#if watchdog.outputTail.trim()}
                <pre
                  class="max-h-36 overflow-auto rounded-md bg-zinc-950/5 px-2 py-1 font-mono text-[11px]/4 whitespace-pre-wrap text-zinc-700 dark:bg-white/6 dark:text-zinc-300">{watchdog.outputTail.trimEnd()}</pre>
              {:else}
                <p class="text-zinc-400 dark:text-zinc-500">No output yet</p>
              {/if}
            </div>
          {/if}
        </li>
      {/each}
    </ul>
    {#if watchdogs.length > shown.length || showAll}
      <button
        type="button"
        class="min-h-9 rounded-lg px-2 py-1 text-left text-sm/5 text-zinc-500 focus-ring hover:text-zinc-950 sm:min-h-8 sm:text-xs/5 dark:text-zinc-400 dark:hover:text-white"
        aria-expanded={showAll}
        onclick={() => (showAll = !showAll)}
      >
        {showAll ? "Show fewer" : `Show ${watchdogs.length - shown.length} more`}
      </button>
    {/if}
  </section>
{/if}
