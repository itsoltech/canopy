<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { workState } from "@canopy/domain/thread-activity";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { awayReason } from "#lib/features/computers/computers.ts";
  import { statusLook } from "#lib/shared/ui/status.ts";
  import { textTones } from "#lib/shared/ui/tone.ts";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import PanelRow from "./PanelRow.svelte";
  import ThreadMenuItems from "./ThreadMenuItems.svelte";

  let {
    thread,
    origin = false,
    side,
  }: { thread: ui.Thread; origin?: boolean; side?: "needs" | "active" | undefined } = $props();

  const overview = useOverview();

  const place = $derived(
    [
      ...(!origin && thread.detachedFromSource ? ["Detached"] : []),
      overview.project(thread.projectId)?.name ?? "Unknown project",
      overview.worker(thread.workerId)?.name ?? "Unknown worker",
    ].join(" · "),
  );

  const status = $derived.by(() => {
    if (thread.status === "archived") return statusLook("archived");

    if (thread.nodeId && awayReason(overview.computer(thread.nodeId))) return statusLook("offline");

    if (side === "needs") return statusLook("waiting_input");

    switch (workState(thread)) {
      case "needs":
        return statusLook("waiting_input");
      case "starting":
        return statusLook(thread.status === "creating" ? "creating" : "queued");
      case "background":
        return { label: "Background tasks", tone: "sky" as const };
      case "idle":
        if (side === "active") return { label: "Side thread active", tone: "sky" as const };

        return statusLook(thread.status === "idle" && thread.lastTurnStatus ? thread.lastTurnStatus : thread.status);
      default:
        return statusLook(thread.status);
    }
  });
</script>

<div class="flex min-w-0 items-center">
  <PanelRow
    icon={origin ? "arrow-turn-up-right" : "arrow-turn-down-right"}
    href="/threads/{thread.id}"
    class="flex-1 py-1"
  >
    <span class="flex min-w-0 flex-wrap items-start gap-x-2">
      <span class="line-clamp-2 min-w-0 flex-[1_1_6rem] wrap-anywhere whitespace-normal" title={thread.title}
        >{thread.title}</span
      >
      <span class={["shrink-0 text-sm/5 sm:text-xs/5", textTones[status.tone]]}>{status.label}</span>
    </span>
    <span class="block truncate text-sm/5 text-zinc-500 sm:text-xs/5 dark:text-zinc-400" title={place}>{place}</span>
  </PanelRow>
  {#if !origin}
    <DropdownMenu label="Thread actions" placement="bottom-end">
      {#snippet trigger(props)}
        <IconButton
          icon="ellipsis-horizontal"
          size="sm"
          label={`Actions for ${thread.title}`}
          tooltipText="Thread actions"
          {...props}
        />
      {/snippet}
      <ThreadMenuItems {thread} />
    </DropdownMenu>
  {/if}
</div>
