<script lang="ts">
  import type { bots } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";

  let {
    item,
    onreveal,
    class: className,
  }: { item: bots.BotApproval; onreveal: () => void; class?: ClassValue } = $props();

  const overview = useOverview();
  const question = $derived(item.kind === "question");

  const asked = $derived(
    question
      ? item.prompt
      : (item.prompt.split("\n", 1)[0] ?? "").replace(/^Needs approval · /, "") || "Approve an action",
  );

  const origin = $derived(
    item.routineTitle ||
      (item.threadId ? overview.threads.get(item.threadId)?.title || "Thread" : item.parked ? "Reminder" : ""),
  );
</script>

<li class={className}>
  <button
    type="button"
    class="-mx-2 flex w-[calc(100%+1rem)] items-center gap-2 rounded-lg px-2 py-2 text-left focus-ring hover:bg-zinc-950/4 dark:hover:bg-white/5"
    onclick={onreveal}
  >
    <span class="grid min-w-0 flex-1 gap-1">
      <span class="truncate text-sm/5 text-amber-700 sm:text-xs/5 dark:text-amber-400">
        {question ? "Question" : "Approval request"}{origin ? ` · ${origin}` : ""}
      </span>
      <span class="line-clamp-2 wrap-anywhere">{asked}</span>
      <span class="sr-only">Show in chat</span>
    </span>
    <Icon name="chevron-right" />
  </button>
</li>
