<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { changeSavedReply, savingReply, useSavedReplies } from "./saved-replies.svelte.ts";
  import { openSavedReply } from "./open-saved-reply.svelte.ts";

  let {
    thread,
    turn,
    itemId,
    class: className,
  }: {
    thread: ui.Thread;
    turn: ui.Turn;
    itemId: string;
    class?: ClassValue;
  } = $props();

  const read = useSavedReplies();
  const list = $derived(read());
  const target = $derived({ threadId: thread.id, turnId: turn.id, itemId });

  const saved = $derived(
    list?.data?.replies.find((r) => r.threadId === thread.id && r.turnId === turn.id && r.itemId === itemId),
  );

  const pending = $derived(savingReply(target));
</script>

{#if list?.data}
  <span class={["inline-flex items-center", className]} data-saved={saved ? "" : undefined}>
    <IconButton
      icon="flag"
      label={saved ? "Mark as reviewed" : "Save for later"}
      aria-description={saved ? "Saved for later" : undefined}
      iconClass={saved && "text-brand-600 dark:text-brand-400"}
      size="sm"
      loading={pending}
      disabled={!!list.error}
      onclick={(event) => {
        if (event.detail < 2) void changeSavedReply(target, saved);
      }}
    />
    {#if saved?.canRequestChanges && !thread.archivedAt && !thread.worktree?.removedAt && thread.import?.mode !== "history"}
      {@const reply = saved}
      <IconButton
        icon="arrow-uturn-left"
        label="Request changes"
        aria-description="Add a quote to your draft"
        size="sm"
        disabled={pending || !!list.error}
        onclick={() => void openSavedReply(reply, true)}
      />
    {/if}
  </span>
{/if}

<style>
  /* Keep the same flag in place while the save settles. */
  span :global(button:first-child .ui-icon path) {
    fill: currentColor;
    fill-opacity: 0;
  }
  span[data-saved] :global(button:first-child .ui-icon path) {
    fill-opacity: 1;
  }
  @media (prefers-reduced-motion: no-preference) {
    :global(html[data-motion="full"]) span :global(button:first-child .ui-icon path) {
      --morph-dur: var(--duration-quick);
      --morph-ease: var(--ease-out);
      transition: fill-opacity var(--morph-dur) var(--morph-ease);
    }
  }
</style>
