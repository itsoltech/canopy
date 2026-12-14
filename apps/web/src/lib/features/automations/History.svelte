<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";

  let { item, class: className }: { item: ui.Automation; class?: ClassValue } = $props();
  const overview = useOverview();
</script>

<div class={["grid gap-3 text-sm/5 wrap-anywhere", className]}>
  {#if item.enabled && item.status}<p>{item.status}</p>{/if}
  {#if item.nextRunAt}<p>Next check · {new Date(item.nextRunAt).toLocaleString()}</p>{/if}
  <ul class="divide-y divide-zinc-950/10 dark:divide-white/10">
    {#each item.runs as run (run.id)}
      <li class="grid gap-1 py-3">
        <p class="font-medium">{run.status} · {run.event}</p>
        <p class="text-muted">{new Date(run.startedAt).toLocaleString()}</p>
        <p>{run.detail}</p>
        {#if run.status === "Interrupted"}<p>
            Check your threads before running again. Some steps may have finished.
          </p>{/if}
        {#each run.threadIds as id (id)}
          <a class="rounded text-brand-700 underline focus-ring dark:text-brand-400" href="/threads/{id}"
            >{overview.threads.get(id)?.title || "Open thread"}</a
          >
        {/each}
      </li>
    {:else}
      <li class="text-muted">No runs yet.</li>
    {/each}
  </ul>
</div>
