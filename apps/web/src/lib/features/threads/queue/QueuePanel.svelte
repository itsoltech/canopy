<script lang="ts">
  import { untrack } from "svelte";
  import type { AnimationConfig } from "svelte/animate";
  import type { ClassValue } from "svelte/elements";
  import { expand, reorder } from "#lib/shared/ui/motion.ts";
  import { QueueDrag } from "./queue-drag.svelte.ts";
  import type { QueueState } from "./queue-state.svelte.ts";
  import QueueRow from "./QueueRow.svelte";
  import ComposerPanelHeader from "../components/ComposerPanelHeader.svelte";
  import ComposerPanelBody from "../components/ComposerPanelBody.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";

  /**
   * The queued messages, attached above the composer: the composer's surface with only its
   * top corners rounded, sliding under the composer's top edge (`class` sets the overlap). One row per message in
   * the order they run. Rows glide to a new place (`reorder`, FLIP), grow in and shrink out (`expand`); while a row
   * is dragged, the gesture places them instead (`QueueDrag`). Moves are announced politely.
   */
  let {
    queue,
    open = $bindable(),
    delivery,
    ondelivery,
    sandboxBound = false,
    embedded = false,
    compact = false,
    class: className,
  }: {
    queue: QueueState;
    open: boolean;
    delivery: "steer" | "queue";
    ondelivery: (delivery: "steer" | "queue") => void;
    sandboxBound?: boolean;
    embedded?: boolean;
    compact?: boolean;
    class?: ClassValue;
  } = $props();

  const id = $props.id();

  // As with the other panels: in the compact composer the queue opens on its own and stays open after it expands.
  let peek = $state(false);
  const expanded = $derived(compact ? peek : open);

  $effect.pre(() => {
    if (compact || !peek) return;

    open = true;
    peek = false;
  });

  let list = $state<HTMLOListElement>();

  const drag = new QueueDrag({
    list: () => list,
    ondrop: (id, index) => void queue.move(id, index),
  });

  $effect(() => {
    void queue;

    return () => drag.dispose();
  });

  // Rows that start or arrive mid-gesture are measured again (after the update that placed them).
  $effect(() => {
    void queue.rows;
    untrack(() => drag.refresh());
  });

  /** While a row is dragged, the gesture places the rows, not the glide. */
  const glide = (node: Element, positions: { from: DOMRect; to: DOMRect }): AnimationConfig =>
    drag.still ? { duration: 0 } : reorder(node, positions);
</script>

{#if queue.rows.length > 0}
  <section
    data-keeps-compact
    aria-label="Queued messages"
    class={[
      !embedded && "rounded-t-2xl bg-white ring-1 ring-zinc-950/10 dark:bg-zinc-950 dark:ring-white/10",
      className,
    ]}
  >
    <ComposerPanelHeader
      {expanded}
      controls="{id}-queue"
      onclick={(wasExpanded) => {
        if (compact) peek = !wasExpanded;
        else open = !wasExpanded;
      }}
    >
      <Icon name="queue-list" size="sm" />
      <p class="min-w-0 flex-1 truncate text-zinc-700 tabular-nums dark:text-zinc-300">{queue.rows.length} queued</p>
    </ComposerPanelHeader>
    <ComposerPanelBody id="{id}-queue" open={expanded}>
      <!-- overflow-clip: the lifted, tilted row would otherwise add scrollable overflow (scrollbars) to the body. -->
      <ol bind:this={list} role="list" class="relative grid grid-cols-1 overflow-clip">
        {#each queue.rows as turn, index (turn.id)}
          <li data-queue-row={turn.id} class="relative" animate:glide transition:expand>
            <QueueRow
              {turn}
              {index}
              count={queue.rows.length}
              running={queue.running}
              fallback={queue.fallback(turn.id)}
              editing={queue.editing?.id === turn.id}
              drag={drag.phase(turn.id)}
              offset={drag.offset(turn.id)}
              delivery={sandboxBound ? undefined : delivery}
              onmove={(to) => void queue.move(turn.id, to)}
              ondragstart={(event) => drag.start(event, turn.id)}
              onsteer={sandboxBound ? undefined : () => void queue.steer(turn)}
              ondelete={() => void queue.remove(turn)}
              onedit={queue.editing ? undefined : () => (queue.editing = turn)}
              {ondelivery}
            />
          </li>
        {/each}
      </ol>
    </ComposerPanelBody>
    <p class="sr-only" role="status">{queue.announcement}</p>
  </section>
{/if}
