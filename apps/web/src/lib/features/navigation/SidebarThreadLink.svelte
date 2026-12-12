<script lang="ts">
  import "./sidebar-rows.css";
  import type { ui } from "@canopy/contracts";
  import { tick, type Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { needsYou, unseenResult } from "#lib/features/threads/activity.ts";
  import { threadDraftPresence } from "#lib/features/drafts/presence.svelte.ts";
  import ThreadHoverCard from "#lib/features/threads/ThreadHoverCard.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import { anchorOnly } from "#lib/shared/ui/Popover.svelte";
  import { longPress } from "#lib/shared/ui/long-press.ts";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import ThreadMenuItems from "#lib/features/threads/components/ThreadMenuItems.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { awayReason } from "#lib/features/computers/computers.ts";
  import { useThreadActions } from "#lib/features/threads/thread-actions.svelte.ts";
  import SidebarQuickArchive from "./SidebarQuickArchive.svelte";
  import { focusAfterArchive } from "./sidebar-focus.ts";
  import SidebarMoveMenu from "./SidebarMoveMenu.svelte";
  import { useSidebarOrder } from "./sidebar-order.svelte.ts";
  import { selectGesture, useSidebarSelection } from "./sidebar-selection.svelte.ts";
  import ThreadBulkMenuItems from "#lib/features/threads/components/ThreadBulkMenuItems.svelte";

  /**
   * The link of a thread row in the sidebar (main and side threads): opens the thread, previews it on hover,
   * or focus (ThreadHoverCard); right click, long press and Menu/Shift+F10 open its actions. What wants you stands out:
   * amber tint when it needs you, violet for a draft outside the open thread, `data-result` while a
   * finished turn waits to be seen. Working alone keeps normal text contrast and uses the activity
   * mark and status instead of a background.
   * The open thread keeps its selected background on hover. ⌘/Ctrl or Shift with a click (or Enter) selects
   * several rows (SidebarSelection); the menu of a selected row then acts on all of them.
   * Layout and padding come from `class`.
   */
  let {
    thread,
    current = false,
    snoozed = false,
    needsAttention = needsYou(thread),
    compact = false,
    quickArchive = false,
    groupedWorktree = false,
    inlineProvider = false,
    dense = false,
    class: className,
    children,
  }: {
    thread: ui.Thread;
    current?: boolean;
    snoozed?: boolean;
    needsAttention?: boolean;
    compact?: boolean;
    quickArchive?: boolean;
    groupedWorktree?: boolean;
    inlineProvider?: boolean;
    dense?: boolean;
    class?: ClassValue;
    children: Snippet;
  } = $props();

  const draft = threadDraftPresence(() => thread.id);
  const overview = useOverview();
  const ordering = useSidebarOrder();
  const actions = useThreadActions();
  const selection = useSidebarSelection();
  const selected = $derived(selection?.has(thread.id) ?? false);

  // The threads the open menu acts on when it opened on a row of a larger selection.
  let group = $state.raw<ui.Thread[]>();

  $effect(() => selection?.register(thread.id, () => thread));

  const away = $derived(thread.nodeId ? awayReason(overview.computer(thread.nodeId)) : undefined);
  const showQuickArchive = $derived(quickArchive && !groupedWorktree);
  const inlineActions = $derived(compact || dense);
  let open = $state(false);
  let archiving = $state(false);

  // Where the menu opens from: the pointer for a right click, under the "…" button for a click on it, under
  // the row for the keyboard and a long press (phones show it as a sheet anyway).
  let via = $state<"row" | "button" | "point">("row");
  let point = $state({ x: 0, y: 0 });
  let rowBox: HTMLElement | undefined = $state();

  // Closing returns focus to the anchor; the pointer's anchor is not focusable, so the row's link takes it.
  $effect(() => {
    if (open || via !== "point") return;
    void tick().then(() => {
      if (document.activeElement === document.body)
        rowBox?.querySelector<HTMLElement>("a")?.focus({ preventScroll: true });
    });
  });

  // A menu opened on a row of a larger selection acts on the whole selection; on any other row it
  // clears the selection, as a plain click would.
  function openMenu() {
    if (!open) {
      if (selected && selection && selection.size > 1) group = selection.threads();
      else {
        group = undefined;
        selection?.clear();
      }
    }

    open = true;
  }

  function choose(event: MouseEvent) {
    const gesture = selection && selectGesture(event);

    if (!gesture) {
      if (event.button === 0) selection?.clear();

      return;
    }

    event.preventDefault();
    selection?.choose(thread.id, gesture, rowBox?.closest("nav") ?? document, event.metaKey || event.ctrlKey);
  }

  function context(event: MouseEvent | KeyboardEvent) {
    event.preventDefault();
    event.stopPropagation();

    if (event instanceof MouseEvent && event.type === "contextmenu" && rowBox) {
      const box = rowBox.getBoundingClientRect();
      point = { x: event.clientX - box.left, y: event.clientY - box.top };
      via = "point";
    } else via = "row";
    openMenu();
  }

  async function archive(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();

    if (archiving || away || thread.deletedAt) return;
    archiving = true;

    try {
      await actions.run("archive", thread, false, focusAfterArchive(rowBox));
    } finally {
      archiving = false;
    }
  }
</script>

{#snippet archiveButton()}
  <SidebarQuickArchive
    archived={thread.status === "archived"}
    label="{thread.status === 'archived' ? 'Unarchive' : 'Archive'} thread {thread.title}"
    disabled={Boolean(away || thread.deletedAt)}
    loading={archiving}
    onclick={(event) => void archive(event)}
  />
{/snippet}

<DropdownMenu
  bind:open={() => open, (value) => (value ? openMenu() : (open = false))}
  label="Actions for {thread.title}"
  sheet
  placement={via === "button" ? "bottom-end" : "bottom-start"}
  class="w-64"
>
  {#snippet trigger(menu)}
    <div
      class="sidebar-action-row group/row relative"
      data-actions-open={open || undefined}
      data-sidebar-archive-row={quickArchive || undefined}
      bind:this={rowBox}
    >
      <span
        aria-hidden="true"
        class="pointer-events-none absolute size-0"
        style:left="{point.x}px"
        style:top="{point.y}px"
        {...via === "point" ? anchorOnly(menu) : {}}
      ></span>
      <ThreadHoverCard {thread} touch="none" disabled={open || Boolean(ordering?.dragging)}>
        {#snippet row(props)}
          <a
            {...props}
            {...via === "row" ? anchorOnly(menu) : {}}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={menu["aria-controls"]}
            oncontextmenu={context}
            ontouchend={(event) => {
              // A long press can open the sheet under the finger before the browser synthesizes a click.
              if (open && event.cancelable) event.preventDefault();
            }}
            onkeydown={(event) => {
              if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) context(event);
            }}
            {@attach longPress(() => {
              via = "row";
              openMenu();
            })}
            onclick={choose}
            onmousedown={(event) => {
              // Shift+click selects rows, not the text between them.
              if (event.shiftKey && selection) event.preventDefault();
            }}
            data-thread-select={thread.id}
            href="/threads/{thread.id}"
            aria-current={current ? "page" : undefined}
            data-snoozed={snoozed || undefined}
            data-result={snoozed ? undefined : unseenResult(thread)}
            data-unread={(!snoozed && thread.markedUnread) || undefined}
            data-draft={(!selected && !snoozed && !current && !away && !needsAttention && draft.current) || undefined}
            data-selected={selected || undefined}
            class={[
              "sidebar-row group focus-ring [-webkit-touch-callout:none] desktop:cursor-default",
              !selected &&
                !snoozed &&
                !away &&
                needsAttention &&
                "bg-amber-500/6 inset-ring inset-ring-amber-500/20 dark:bg-amber-400/6 dark:inset-ring-amber-400/15",
              selected
                ? "bg-brand-500/10 inset-ring inset-ring-brand-500/25 hover:bg-brand-500/14 dark:bg-brand-400/12 dark:inset-ring-brand-400/25 dark:hover:bg-brand-400/16"
                : "aria-[current=page]:bg-zinc-950/6 dark:aria-[current=page]:bg-white/8",
              "data-draft:bg-violet-500/6 data-draft:inset-ring data-draft:inset-ring-violet-500/20 dark:data-draft:bg-violet-400/6 dark:data-draft:inset-ring-violet-400/15",
              !current && !selected && "hover:bg-zinc-950/4 dark:hover:bg-white/4",
              className,
              thread.status === "archived" && !compact && "opacity-60",
              away && "opacity-60 saturate-0",
            ]}
          >
            {@render children()}
            {#if selected}<span class="sr-only">Selected</span>{/if}
            {#if compact && draft.current}<span class="sr-only">Draft</span>{/if}
            {#if away}<span class="sr-only">Read-only. {away}</span>{/if}
            {#if !snoozed && thread.markedUnread}<span class="sr-only">Unread</span><span
                class="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-brand-500"
                aria-hidden="true"
              ></span>{/if}
          </a>
        {/snippet}
      </ThreadHoverCard>
      <!-- Compact rows share the status slot; taller rows keep Archive in the provider slot. -->
      <div
        class={[
          "sidebar-thread-actions pointer-events-none absolute right-[calc(var(--sidebar-row-padding)-(--spacing(1.5)))] flex items-center pointer-coarse:hidden",
          inlineActions
            ? [inlineProvider ? "top-0.5 sm:top-0" : "top-1.5 sm:top-1", "gap-1"]
            : "inset-y-[max(0px,calc(var(--theme-space)*2-(--spacing(1.25))))] flex-col justify-between",
        ]}
      >
        {#if showQuickArchive && inlineActions}{@render archiveButton()}{/if}
        <span
          class="sidebar-swap-action flex rounded-lg bg-white shadow-xs ring-1 ring-zinc-950/10 dark:bg-zinc-800 dark:shadow-none dark:ring-white/10"
        >
          <IconButton
            {...via === "button" ? anchorOnly(menu) : {}}
            icon="ellipsis-horizontal"
            label="Actions for {thread.title}"
            size="sm"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={menu["aria-controls"]}
            onclick={() => {
              via = "button";

              if (open) open = false;
              else openMenu();
            }}
            onkeydown={(event) => {
              via = "button";
              menu.onkeydown?.(event);
            }}
          />
        </span>
        {#if showQuickArchive && !inlineActions}{@render archiveButton()}{/if}
      </div>
    </div>
  {/snippet}
  {#if group}
    <ThreadBulkMenuItems threads={group} done={() => selection?.clear()} />
  {:else}
    <ThreadMenuItems {thread} />
    {#if quickArchive}<SidebarMoveMenu {thread} />{/if}
  {/if}
</DropdownMenu>
