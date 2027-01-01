<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { watchdogEventSummary, watchdogTitle } from "@canopy/domain/process-watchdog";
  import type { ClassValue } from "svelte/elements";
  import Icon from "#lib/shared/ui/Icon.svelte";

  /**
   * Compact system line when a process watchdog wakes the thread (its own turn or a steered note).
   */
  let { notes, class: className }: { notes: readonly ui.ProcessWatchdogNote[]; class?: ClassValue } = $props();

  function toneOf(event: string): "ok" | "error" | "muted" {
    if (event === "error" || event === "worker_lost") return "error";

    if (event === "stdout_match" || event === "stdout_change") return "ok";

    return "muted";
  }
</script>

<ul role="list" class={["flex flex-col gap-1", className]}>
  {#each notes as note, index (`${note.watchdogId}:${index}`)}
    {@const title = watchdogTitle(note)}
    {@const summary = watchdogEventSummary(note)}
    {@const tone = toneOf(note.event)}
    <li class="flex items-start gap-2 text-sm/5 text-zinc-500 sm:text-xs/5 dark:text-zinc-400">
      <span class="flex h-lh shrink-0 items-center">
        <Icon
          name={tone === "error" ? "exclamation-circle" : "eye"}
          tone={tone === "muted" ? "muted" : "inherit"}
          class={[
            "size-3.5",
            tone === "error" && "text-rose-600 dark:text-rose-400",
            tone === "ok" && "text-emerald-600 dark:text-emerald-400",
          ]}
        />
      </span>
      <p class="min-w-0 break-words">
        <span>{summary}</span>
        <span aria-hidden="true">·</span>
        <span class="font-medium text-zinc-700 dark:text-zinc-300">{title}</span>
        {#if note.matchedLine}
          <span aria-hidden="true">·</span>
          <code class="rounded bg-zinc-950/5 px-1 py-0.5 text-[0.85em] dark:bg-white/8">{note.matchedLine}</code>
        {/if}
      </p>
    </li>
  {/each}
</ul>
