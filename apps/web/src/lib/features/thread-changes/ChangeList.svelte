<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import ProjectMark from "#lib/shared/ui/ProjectMark.svelte";
  import { projectGroups } from "./change-labels.ts";
  import ChangeRow from "./ChangeRow.svelte";

  let { changes, class: className }: { changes: readonly ui.ThreadChange[]; class?: ClassValue } = $props();
  const overview = useOverview();
  const groups = $derived(projectGroups(changes));
</script>

<div class={["grid min-w-0 grid-cols-1 gap-6", className]}>
  {#each groups as group (group.id)}
    {@const project = overview.project(group.id)}
    <section class="grid min-w-0 grid-cols-1 gap-1">
      <h2 class="flex min-w-0 items-center gap-2 text-base font-semibold text-ink sm:text-sm">
        <ProjectMark name={group.name} kind={project?.kind} color={project?.color} imageBase64={project?.imageBase64} />
        <span class="min-w-0 wrap-anywhere">{group.name}</span>
      </h2>
      <ul role="list" class="divide-y divide-zinc-950/5 dark:divide-white/10">
        {#each group.entries as entry (`${entry.kind}:${entry.id}`)}
          <li><ChangeRow {entry} /></li>
        {/each}
      </ul>
    </section>
  {/each}
</div>
