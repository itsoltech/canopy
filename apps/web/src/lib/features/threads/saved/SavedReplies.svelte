<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import { formatDateTime, formatRelative, isoDateTime } from "#lib/shared/format.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";
  import { expand } from "#lib/shared/ui/motion.ts";
  import { changeSavedReply, savedReplies, savingReply, useSavedReplies } from "./saved-replies.svelte.ts";
  import { openSavedReply } from "./open-saved-reply.svelte.ts";

  let { class: className }: { class?: ClassValue } = $props();
  const read = useSavedReplies();
  const list = $derived(read());
  const replies = $derived(list?.data?.replies ?? []);
  let open = $state(false);

  function show(reply: ui.SavedReply, revise = false) {
    open = false;
    void openSavedReply(reply, revise);
  }
</script>

{#if list && list.data !== null}
  <div class={className}>
    <Button variant="ghost" size="sm" class="w-full" icon="flag" aria-haspopup="dialog" onclick={() => (open = true)}>
      <span class="min-w-0 flex-1 truncate text-left">Review later</span>
      {#if replies.length}<span class="text-muted tabular-nums">{replies.length}</span>{/if}
    </Button>
  </div>
  <Dialog title="Review later" bind:open stickyHeader>
    {#if open}
      {#if list.error}
        <EmptyState title="Could not load saved replies">
          {#snippet action()}
            <Button size="sm" loading={list.loading} onclick={() => void savedReplies.reload().catch(() => {})}
              >Retry</Button
            >
          {/snippet}
        </EmptyState>
      {:else if !list.data}
        <p role="status" class="text-base text-muted sm:text-sm">Loading replies…</p>
      {:else if !replies.length}
        <EmptyState title="No saved replies" description="Choose “Save for later” on an agent’s reply." />
      {:else}
        <ul class="divide-y divide-zinc-950/10 dark:divide-white/10">
          {#each replies as reply (reply.id)}
            <li out:expand={{ instantReduced: true }} onoutrostart={(event) => (event.currentTarget.inert = true)}>
              <div class="grid min-w-0 gap-1 py-2">
                <button
                  type="button"
                  class="grid min-w-0 gap-1 rounded-lg px-2 py-1.5 text-left text-base/6 focus-ring hover:bg-zinc-950/5 sm:text-sm/5 dark:hover:bg-white/5"
                  onclick={() => show(reply)}
                >
                  <span class="flex min-w-0 items-baseline gap-2">
                    <span class="min-w-0 flex-1 truncate font-medium">{reply.threadTitle || "Untitled thread"}</span>
                    {#if reply.savedAt}
                      <time
                        class="shrink-0 text-sm text-muted sm:text-xs"
                        datetime={isoDateTime(reply.savedAt)}
                        title={formatDateTime(reply.savedAt)}>{formatRelative(reply.savedAt)}</time
                      >
                    {/if}
                  </span>
                  <span class="line-clamp-2 [overflow-wrap:anywhere] text-zinc-700 dark:text-zinc-300"
                    >{reply.preview}</span
                  >
                  {#if reply.archived || reply.hasNewerReply}
                    <span class="flex flex-wrap gap-x-3 text-sm text-muted sm:text-xs">
                      {#if reply.archived}<span>Archived</span>{/if}
                      {#if reply.hasNewerReply}<span>Newer reply</span>{/if}
                    </span>
                  {/if}
                </button>
                <div class="flex flex-wrap items-center gap-x-1 gap-y-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={savingReply(reply)}
                    onclick={(event) => {
                      if (event.detail < 2) void changeSavedReply(reply, reply);
                    }}>Mark as reviewed</Button
                  >
                  {#if reply.canRequestChanges}
                    <Button size="sm" variant="ghost" disabled={savingReply(reply)} onclick={() => show(reply, true)}
                      >Request changes</Button
                    >
                  {/if}
                </div>
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  </Dialog>
{/if}
