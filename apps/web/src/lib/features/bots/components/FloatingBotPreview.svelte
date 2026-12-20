<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import IconButton from "#lib/shared/ui/IconButton.svelte";

  let {
    minimized,
    children,
    class: className,
  }: { minimized: boolean; children: Snippet<[Snippet]>; class?: ClassValue } = $props();

  let roomWidth = $state(0);
  let roomHeight = $state(0);
  let cardHeight = $state(0);
  let preferredWidth = $state(240);
  let x = $state<number>();
  let y = $state<number>();
  const maxWidth = $derived(Math.min(roomWidth, 440));
  const minWidth = $derived(Math.min(maxWidth, 224));
  const width = $derived(Math.max(minWidth, Math.min(preferredWidth, maxWidth)));
  const left = $derived(Math.max(0, Math.min(x ?? roomWidth, roomWidth - width)));
  const top = $derived(Math.max(0, Math.min(y ?? 0, roomHeight - cardHeight)));

  // Use spare space below a short transcript. In a long chat, leave the latest messages visible.
  function place(card: HTMLElement) {
    const area = card.parentElement?.getBoundingClientRect();
    const feed = card.closest("[data-mascot-chat]")?.querySelector('[role="feed"]')?.getBoundingClientRect();

    if (y === undefined && area && feed && area.bottom - feed.bottom >= card.clientHeight + 12)
      y = area.height - card.clientHeight;
  }

  let gesture:
    | { id: number; x: number; y: number; left: number; top: number; width: number; resize: boolean }
    | undefined;

  let moved = false;

  function begin(event: PointerEvent & { currentTarget: HTMLElement }) {
    if (gesture || event.button !== 0 || !event.isPrimary || !(event.target instanceof Element)) return;
    const button = event.target.closest("button");

    if (event.target.closest("dialog") || (button && !button.hasAttribute("data-grip"))) return;
    const resize = button?.dataset["grip"] === "resize";
    moved = false;
    gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, left, top, width, resize };
    (button ?? event.currentTarget).setPointerCapture(event.pointerId);
  }

  function resizeTo(value: number, right: number) {
    preferredWidth = Math.min(maxWidth, Math.max(minWidth, value));
    x = Math.max(0, right - preferredWidth);
  }

  function move(event: PointerEvent) {
    if (gesture?.id !== event.pointerId) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;

    if (!moved && Math.hypot(dx, dy) < 4) return;
    moved = true;

    if (gesture.resize) {
      resizeTo(gesture.width + (Math.abs(dx) >= Math.abs(dy) ? -dx : dy), gesture.left + gesture.width);
    } else {
      x = Math.max(0, Math.min(roomWidth - width, gesture.left + dx));
      y = Math.max(0, Math.min(roomHeight - cardHeight, gesture.top + dy));
    }
  }

  function end(event: PointerEvent) {
    if (gesture?.id === event.pointerId) gesture = undefined;
  }

  function key(event: KeyboardEvent, resize = false) {
    const dx = event.key === "ArrowRight" ? 16 : event.key === "ArrowLeft" ? -16 : 0;
    const dy = event.key === "ArrowDown" ? 16 : event.key === "ArrowUp" ? -16 : 0;

    if (!dx && !dy) return;
    event.preventDefault();
    event.stopPropagation();

    if (resize) resizeTo(width + dy - dx, left + width);
    else {
      x = left + dx;
      y = top + dy;
    }
  }
</script>

{#snippet handle()}
  <IconButton
    size="sm"
    icon="bars-2"
    label="Move preview"
    data-grip="move"
    class="cursor-grab touch-none active:cursor-grabbing"
    onkeydown={(event) => key(event)}
    onclick={(event) => {
      if (event.detail && moved) return;
      x = left > 0 ? 0 : roomWidth - width;
      y = top > 0 ? 0 : roomHeight - cardHeight;
    }}
  />
{/snippet}

<div class={["absolute inset-0", className]} bind:clientWidth={roomWidth} bind:clientHeight={roomHeight}>
  {#if roomWidth && roomHeight >= 44}
    <div
      role="group"
      aria-label="Floating preview"
      {@attach place}
      class="pointer-events-auto absolute cursor-grab rounded-xl shadow-lg select-none active:cursor-grabbing dark:shadow-none"
      bind:clientHeight={cardHeight}
      style:left={`${left}px`}
      style:top={`${top}px`}
      style:width={`${width}px`}
      style:--pip-height={`${roomHeight}px`}
      onpointerdown={begin}
      onpointermove={move}
      onlostpointercapture={end}
      onpointercancel={end}
      onpointerup={end}
    >
      {@render children(handle)}
      {#if !minimized && cardHeight > 90}
        <button
          type="button"
          class="absolute bottom-0 left-0 flex size-10 cursor-nesw-resize touch-none items-end rounded-bl-xl p-1.5 focus-ring"
          aria-label="Resize preview"
          data-grip="resize"
          onkeydown={(event) => key(event, true)}
          onclick={(event) => {
            if (!event.detail || !moved) resizeTo(width === maxWidth ? minWidth : maxWidth, left + width);
          }}
        >
          <span class="size-3 rounded-bl-md border-b-[3px] border-l-[3px] border-white drop-shadow-[0_1px_2px_black]"
          ></span>
        </button>
      {/if}
    </div>
  {/if}
</div>
