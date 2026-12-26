<script lang="ts">
  import { idleDelay } from "@canopy/client-state/playful";
  import PlayfulQuote from "./PlayfulQuote.svelte";
  import { briefLine, threadAside } from "./aside.svelte.ts";

  let {
    threadId,
    idleSince,
    onfocus,
  }: {
    threadId: string;
    idleSince: number | undefined;
    onfocus: () => void;
  } = $props();

  let dismissed = $state<number>();

  const idle = briefLine(
    () => (idleSince !== undefined && dismissed !== idleSince ? "idle" : undefined),
    () => (idleSince ?? 0) + idleDelay,
  );

  const notice = $derived(threadAside(threadId));
  const reminder = $derived(idle());
</script>

<!-- A second line can use the 10px of padding above the toolbar without moving its buttons. -->
<div class="flex h-5 min-w-0 items-start gap-2" class:justify-end={notice?.kind === "model"}>
  {#if notice}
    <PlayfulQuote kind={notice.kind} text={notice.text} wrap />
  {:else if reminder}
    <PlayfulQuote kind="idle" text={reminder} wrap />
    <button
      type="button"
      class="shrink-0 rounded font-medium text-accent focus-ring hover:underline"
      onclick={() => {
        dismissed = idleSince;
        onfocus();
      }}>Back to work</button
    >
  {/if}
</div>
