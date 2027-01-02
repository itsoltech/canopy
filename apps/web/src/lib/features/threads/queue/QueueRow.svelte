<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { queuedSteerStatus, queuePreview } from "@canopy/domain/queue";
  import { tick } from "svelte";
  import type { DragPhase } from "./queue-drag.svelte.ts";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import { overrides, ownMessage } from "./queue.ts";
  import McpOrigin from "../components/McpOrigin.svelte";
  import QueueHandle from "./QueueHandle.svelte";
  import QueueRowMenu from "./QueueRowMenu.svelte";
  import QueueSummary from "./QueueSummary.svelte";

  /**
   * One queued message: the text on one line, what it overrides, and its actions — Steer (into the running turn
   * now), delete, and "…". With multiple messages, drag the handle (the queue icon; the grip on hover or focus,
   * always on touch), or press Alt+↑/↓ anywhere in the row (↑/↓ on the handle). While dragged (`drag`) the row
   * lifts, tilts and follows the pointer (`offset`), the rows it passes slide aside, and on release it settles
   * into its new slot (QueueDrag).
   */
  let {
    turn,
    index,
    count,
    running,
    fallback,
    editing,
    drag,
    offset,
    delivery,
    onmove,
    ondragstart,
    onsteer,
    ondelete,
    onedit,
    ondelivery,
    class: className,
  }: {
    turn: ui.Turn;
    index: number;
    count: number;
    running: boolean;
    /** The steer that could not join the running turn: this message runs at its place instead. */
    fallback: ui.Steer | undefined;
    editing: boolean;
    drag: DragPhase | undefined;
    offset: number;
    delivery: "steer" | "queue" | undefined;
    onmove: (index: number) => void;
    ondragstart: (event: PointerEvent) => void;
    onsteer?: (() => void) | undefined;
    ondelete: () => void;
    onedit?: (() => void) | undefined;
    ondelivery: (delivery: "steer" | "queue") => void;
    class?: ClassValue;
  } = $props();

  const preview = $derived(queuePreview(turn));
  const text = $derived(preview.text || preview.summary);
  const hints = $derived(overrides(turn));
  const own = $derived(ownMessage(turn));
  let handle = $state<HTMLButtonElement>();

  /** Moves the row and keeps the focus on its handle (the row's element moves in the list). */
  function move(to: number) {
    if (to < 0 || to >= count || to === index) return;
    onmove(to);
    void tick().then(() => handle?.focus());
  }

  function onkeydown(event: KeyboardEvent) {
    if (count < 2 || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;

    // ↑/↓ alone on the handle; Alt+↑/↓ anywhere in the row.
    if (!event.altKey && event.target !== handle) return;
    event.preventDefault();
    move(index + (event.key === "ArrowUp" ? -1 : 1));
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions (keys bubble from the row's buttons) -->
<div
  class={[
    "group/row relative rounded-xl motion-reduce:transition-none",
    drag === "held" &&
      "z-10 scale-(--scale-lift) rotate-(--rotate-tilt) cursor-grabbing bg-white shadow-md ring-1 ring-zinc-950/10 transition-[scale,rotate,box-shadow,background-color] duration-(--duration-quick) ease-smooth-out dark:bg-zinc-800 dark:shadow-none dark:ring-white/10",
    drag === "settling" &&
      "z-10 transition-[translate,scale,rotate,box-shadow,background-color] duration-(--duration-fast) ease-smooth-out",
    drag === "shifted" && "transition-[translate] duration-(--duration-fast) ease-smooth-out",
    className,
  ]}
  style:translate={drag ? `0 ${offset}px` : undefined}
  {onkeydown}
>
  <div class="flex min-h-12 items-center gap-1 px-3 sm:min-h-7 sm:[&_.ui-button]:focus-visible:-outline-offset-2">
    {#if count > 1}
      <QueueHandle label={text} bind:element={handle} {ondragstart} />
    {:else}
      <span class="size-4 shrink-0" aria-hidden="true"></span>
    {/if}
    <div class="flex min-w-0 flex-1 items-center gap-1">
      {#if turn.viaMcp}<McpOrigin message />{/if}
      {#if preview.text}
        <p
          class="min-w-0 flex-1 truncate text-(length:--type-compact)/5 text-zinc-700 sm:text-xs/5 dark:text-zinc-300"
          title={preview.text}
        >
          {preview.text}
        </p>
      {/if}
      {#if preview.summary}
        <QueueSummary {...preview} class={preview.text ? "max-w-1/2" : "max-w-full"} />
      {/if}
    </div>
    {#if hints.length > 0}
      <p
        class="max-w-[25%] min-w-0 shrink truncate text-xs/5 text-zinc-500 max-sm:hidden dark:text-zinc-400"
        title="Runs with {hints.join(', ')}"
      >
        {hints.join(" · ")}
      </p>
    {/if}
    {#if editing}
      <span class="shrink-0 text-xs/5 text-muted" role="status">Editing</span>
    {:else}
      {#if own && running && onsteer}
        <span class="flex shrink-0" {@attach tooltip("Send it into the running turn now")}>
          <Button variant="text" size="sm" icon="arrow-turn-down-right" onclick={onsteer}
            ><span class="max-sm:sr-only">Steer</span></Button
          >
        </span>
      {/if}
      {#if own}
        <IconButton icon="trash" label="Delete" size="sm" onclick={ondelete} />
      {/if}
      <QueueRowMenu {index} {count} {hints} {delivery} onedit={own ? onedit : undefined} onmove={move} {ondelivery} />
    {/if}
  </div>
  {#if fallback}
    <p
      class="px-8 pb-1 text-(length:--type-compact)/5 text-amber-700 sm:text-xs/5 dark:text-amber-400"
      role="status"
      title={fallback.reason || undefined}
    >
      {queuedSteerStatus(fallback.reason)}
    </p>
  {/if}
</div>
