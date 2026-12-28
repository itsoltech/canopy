<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import AgentRoleOrigin from "#lib/features/agent-roles/AgentRoleOrigin.svelte";
  import ScheduleOrigin from "#lib/features/schedules/ScheduleOrigin.svelte";
  import type { ThreadState } from "#lib/features/threads/thread-state.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";
  import SubagentOrigin from "./SubagentOrigin.svelte";

  /** Above the thread's timeline: earlier messages, where the thread came from, or that it has none yet. */
  let {
    view,
    thread,
    parent,
    worker,
    closed,
    empty,
  }: {
    view: ThreadState;
    thread: ui.Thread | undefined;
    parent: ui.Thread | undefined;
    worker: ui.Worker | undefined;
    closed: boolean;
    /** The timeline has no rows. */
    empty: boolean;
  } = $props();
</script>

{#if view.hasMore}
  <!-- Leave room for incoming pages above a short initial window, keeping the latest answer by the composer. -->
  <div class="flex grow items-end justify-center py-3">
    <Button size="sm" variant="ghost" disabled={view.history.loading} onclick={() => void view.history.load()}
      >{view.history.loading ? "Loading earlier messages…" : "Show earlier messages"}</Button
    >
    {#if view.history.error}<p role="status" class="text-sm text-red-600 dark:text-red-400">
        {view.history.error}
      </p>{/if}
  </div>
{/if}
{#if thread?.scheduleId}<ScheduleOrigin {thread} class="pt-4" />{/if}
{#if thread?.spawnedByAgent && thread.parentThreadId}
  <SubagentOrigin
    parentThreadId={thread.parentThreadId}
    parentTitle={parent?.title}
    role={thread.agentRole}
    class="mt-4"
  />
{:else if thread?.agentRole}
  <AgentRoleOrigin role={thread.agentRole} class="mt-4" />
{/if}
{#if view.loaded && empty}
  <EmptyState
    title={thread?.status === "creating" ? "Starting the thread" : "No messages yet"}
    description={thread?.status === "creating"
      ? `Setting up the agent on ${worker?.name ?? "the worker"}.`
      : closed
        ? "This thread closed before anyone said a word."
        : ""}
    class="mt-8"
  />
{/if}
