<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import AgentWell from "./items/AgentWell.svelte";
  import ThreadLink from "./items/ThreadLink.svelte";
  import { slugName } from "#lib/features/agent-roles/roles.ts";

  /**
   * Top of a subagent's timeline: which thread's agent started it, in which project role (`role`, the slug the
   * thread stored when it started) and where its result goes.
   */
  let {
    parentThreadId,
    parentTitle,
    role = "",
    class: className,
  }: {
    parentThreadId: string;
    parentTitle?: string | undefined;
    role?: string;
    class?: ClassValue;
  } = $props();
</script>

<AgentWell class={["grid min-w-0 gap-1", className]}>
  <p
    class="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-base/6 text-zinc-700 sm:text-sm/6 dark:text-zinc-300"
  >
    Subagent started by <ThreadLink threadId={parentThreadId} fallback={parentTitle || "the parent thread"} />
    {#if role}as <span class="font-medium text-zinc-900 dark:text-zinc-100" title={role}>{slugName(role)}</span>{/if}
  </p>
  <p class="text-sm/5 text-pretty text-zinc-500 sm:text-xs/5 dark:text-zinc-400">
    The parent agent receives the final reply by default. You can steer the subagent here.
  </p>
</AgentWell>
