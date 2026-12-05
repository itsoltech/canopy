<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import CopyButton from "#lib/shared/ui/CopyButton.svelte";
  import { useThreadDirectory } from "../thread-directory.ts";
  import { turnReveal } from "../turn-reveal.svelte.ts";
  import MessageActionRow from "./MessageActionRow.svelte";
  import MessageTime from "./MessageTime.svelte";
  import RewindButton from "./RewindButton.svelte";

  let { turn }: { turn: ui.Turn } = $props();
  const directory = useThreadDirectory();
  const actions = $derived(Boolean(turn.startedAt && !turn.inherited));

  turnReveal.listen();
</script>

<div data-shown={turnReveal.shows(turn.id) || undefined}>
  <MessageActionRow class="justify-end">
    {#if actions}
      {#if directory.canRewind && !turn.rewindId}<RewindButton threadId={directory.currentId} turnId={turn.id} />{/if}
      <CopyButton text={turn.messageText || turn.inputText} label="Copy message" />
    {/if}
    {#if turn.queuedAt}<MessageTime at={turn.queuedAt} compactOnHover class={actions ? "pl-1.5" : ""} />{/if}
  </MessageActionRow>
</div>
