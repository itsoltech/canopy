<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import AgentWell from "#lib/features/threads/components/items/AgentWell.svelte";
  import { slugName } from "./roles.ts";

  /**
   * Top of a thread started in a project role. The thread stores the role's slug and the instructions it started
   * with, so this names the role from the slug: a later edit of the role's file does not change it.
   */
  let { role, class: className }: { role: string; class?: ClassValue } = $props();
</script>

<AgentWell class={["grid min-w-0 gap-1", className]}>
  <p class="text-base/6 text-zinc-700 sm:text-sm/6 dark:text-zinc-300">
    Started as <span class="font-medium text-zinc-900 dark:text-zinc-100" title={role}>{slugName(role)}</span>
  </p>
  <p class="text-sm/5 text-pretty text-zinc-500 sm:text-xs/5 dark:text-zinc-400">
    The agent follows the role’s instructions from when the thread started.
  </p>
</AgentWell>
