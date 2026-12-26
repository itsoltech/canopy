<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import type { ExploreTask } from "./catalog.ts";
  import type { TaskHistory } from "./task-history.svelte.ts";

  let {
    task,
    history,
    id,
    onchange,
    class: className,
  }: { task: ExploreTask; history: TaskHistory; id?: string; onchange?: () => void; class?: ClassValue } = $props();

  const saved = $derived(history.favorites.includes(task.id));
</script>

{#if history.scope}
  <IconButton
    {id}
    size="sm"
    icon="star"
    class={[className]}
    label={saved ? `Remove “${task.title}” from favorites` : `Add “${task.title}” to favorites`}
    aria-pressed={saved}
    iconClass={[saved && "text-amber-600 dark:text-amber-400 [&_path]:fill-current"]}
    onclick={() => {
      history.toggle(task.id);
      onchange?.();
    }}
  />
{/if}
