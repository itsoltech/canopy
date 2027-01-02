<script lang="ts">
  import { tick } from "svelte";
  import PullRequestTabIcon from "#lib/features/github/PullRequestTabIcon.svelte";
  import McpOrigin from "#lib/features/threads/components/McpOrigin.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import FileIcon from "#lib/shared/ui/FileIcon.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import LiveText from "#lib/shared/ui/LiveText.svelte";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import { fitWorkspaceTabs, workspaceTabRows } from "./workspace-tab-layout.ts";
  import { workspaceVersion } from "./workspace.svelte.ts";
  import type { ThreadWorkspace } from "./thread-workspace.svelte.ts";
  import WorkspaceClose from "./WorkspaceClose.svelte";
  import WorkspaceCommands from "./WorkspaceCommands.svelte";

  let {
    state: workspace,
    title,
    titleGenerating = false,
    createdViaMcp = false,
    working = false,
    pending = 0,
    class: className = "",
  }: {
    state?: ThreadWorkspace;
    title: string;
    titleGenerating?: boolean;
    createdViaMcp?: boolean;
    working?: boolean;
    pending?: number;
    class?: string;
  } = $props();

  const view = $derived(workspace?.view);
  const threadLabel = $derived(createdViaMcp ? `${title} · Started via MCP` : title);
  const onclose = (id: string) => workspace?.close(id);
  let width = $state(0);
  let sizes = $state<(readonly ResizeObserverSize[])[]>([]);
  let menuSize = $state.raw<readonly ResizeObserverSize[]>([]);
  let root = $state<HTMLDivElement>();
  let focused = $state("thread");

  /** A pull request tab's state and checks in words, reported by its icon. */
  let statuses = $state<Record<string, string>>({});

  const tabs = $derived.by(() => {
    void workspaceVersion();

    return workspaceTabRows(title, view?.tabs ?? []);
  });

  const active = $derived(tabs.find((tab) => tab.id === (view?.active ?? "thread")) ?? tabs[0]!);

  $effect(() => {
    focused = active.id;
  });

  const widths = $derived(tabs.map((_, i) => sizes[i]?.[0]?.inlineSize ?? width + 1));
  const range = $derived(fitWorkspaceTabs(widths, tabs.indexOf(active), width, menuSize[0]?.inlineSize ?? 0));
  const visible = $derived([tabs[0]!, ...tabs.slice(range.start, range.end)]);
  const hidden = $derived([...tabs.slice(1, range.start), ...tabs.slice(range.end)]);
  const hasDirty = $derived(hidden.some((tab) => tab.dirty));

  const moreLabel = $derived(
    `${hidden.length} more ${hidden.length === 1 ? "tab" : "tabs"}${hasDirty ? ", Unsaved changes" : ""}`,
  );

  const titleLimit = "max-w-[min(20rem,50cqw)] @max-[20rem]/tabs:max-w-[38cqw] @max-[12rem]/tabs:max-w-[30cqw]";
  const titleMinimum = "max-w-[min(12rem,38cqw)] @max-[12rem]/tabs:max-w-[30cqw]";
  const labelLayout = "flex min-w-0 items-center gap-1.5 text-sm @max-[12rem]/tabs:gap-0.5 @max-[12rem]/tabs:px-0.5";
  const filePadding = "pr-(--workspace-tab-inset) pl-(--workspace-tab-padding)";

  const menuLayout =
    "flex h-8 min-w-8 items-center justify-center gap-1 rounded-md px-2 text-sm tabular-nums sm:text-xs @max-[16rem]/tabs:px-1";

  // If a resize or close removes the focused tab, keep keyboard focus in the strip.
  $effect.pre(() => {
    const losingTab = !visible.some((tab) => tab.id === focused) && root?.querySelector("[data-workspace-tab]:focus");
    const losingMenu = !hidden.length && root?.querySelector('[aria-haspopup="menu"]:focus');

    if (!losingTab && !losingMenu) return;
    focused = active.id;
    // Focus shows a tooltip with its own ResizeObserver. Start it after this resize delivery.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) void focusActive();
    });
  });

  async function focusActive() {
    await tick();
    root?.querySelector<HTMLButtonElement>(`[data-workspace-tab][aria-selected="true"]`)?.focus();
  }

  function middleClick(event: MouseEvent) {
    if (event.button !== 1 || !(event.target instanceof Element)) return;
    const id = event.target.closest<HTMLElement>(".workspace-tab")?.dataset["tabId"];

    if (!id) return;
    // Prevent autoscroll on press; close on release without selecting the tab.
    event.preventDefault();

    if (event.type === "auxclick" && id !== "thread") onclose(id);
  }

  function keydown(event: KeyboardEvent) {
    if (event.isComposing) return;
    const buttons = [...(root?.querySelectorAll<HTMLButtonElement>("[data-workspace-tab]") ?? [])];
    const index = buttons.findIndex((button) => button === event.target);

    if (index < 0) return;
    let next: number | undefined;

    if (event.key === "ArrowLeft") next = (index - 1 + buttons.length) % buttons.length;

    if (event.key === "ArrowRight") next = (index + 1) % buttons.length;

    if (event.key === "Home") next = 0;

    if (event.key === "End") next = buttons.length - 1;

    if (next !== undefined) {
      event.preventDefault();
      const button = buttons[next];

      if (button) {
        focused = button.dataset["tabId"] ?? active.id;
        button.focus();
      }
    }

    if (event.key === "Delete" && event.target instanceof HTMLElement) {
      const id = event.target.dataset["tabId"];

      if (id && id !== "thread") {
        event.preventDefault();
        onclose(id);
      }
    }
  }
</script>

{#snippet more(count: number)}
  <span class="@max-[20rem]/tabs:hidden">{count} more {count === 1 ? "tab" : "tabs"}</span>
  <span
    class="tab-stack relative mt-0.5 min-w-4.5 rounded border px-0.5 text-center text-xs/4 font-medium @min-[20rem]/tabs:hidden"
    >{count}</span
  >
  <Icon name="chevron-down" size="xs" class="@max-[16rem]/tabs:hidden" />
{/snippet}

{#snippet threadMarks(single = false)}
  {#if createdViaMcp}
    <McpOrigin class={single ? "@max-[7rem]/tabs:hidden" : "@max-[16rem]/tabs:hidden"} />
  {/if}
  <span class="min-w-3 shrink-0 text-brand-600 tabular-nums dark:text-brand-400">{pending || (working ? "•" : "")}</span
  >
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  bind:this={root}
  bind:contentRect={null, (rect: DOMRectReadOnly) => (width = rect.width)}
  class={["density-chrome @container/tabs relative flex h-full min-w-0 items-center", className]}
  onkeydown={keydown}
  onmousedown={middleClick}
  onauxclick={middleClick}
>
  <!-- Measure labels independently of the visible slice, without mounting live icons or controls.
       Short files use their natural width. Long ones can shrink from 12 to 8 rem before overflow. -->
  {#if tabs.length > 1}
    <div inert aria-hidden="true" class="invisible absolute inset-x-0 flex h-0 overflow-hidden whitespace-nowrap">
      {#each tabs as tab, i}
        <span bind:borderBoxSize={sizes[i]} class={["flex shrink-0", i === 0 ? titleMinimum : "max-w-32"]}>
          {#if i === 0}
            <span class={[labelLayout, "px-(--workspace-tab-padding)"]}>{tab.name}{@render threadMarks()}</span>
          {:else}
            <span class={[labelLayout, filePadding]}>
              <span class={["size-4 shrink-0", tab.file && !tab.busy && !tab.error && "@max-[16rem]/tabs:hidden"]}
              ></span>
              <span class={["truncate", tab.preview && "pr-0.5 italic"]}>{tab.name}</span>
            </span>
            <span class="size-6 shrink-0 @min-[12rem]/tabs:mr-1"></span>
          {/if}
        </span>
      {/each}
      <span class="flex shrink-0 pl-1" bind:borderBoxSize={menuSize}>
        <span class={menuLayout}>{@render more(tabs.length - 1)}</span>
      </span>
    </div>
  {/if}
  <div role="tablist" aria-label="Workspace tabs" class="flex h-full min-w-0">
    {#each visible as tab (tab.id)}
      <div
        class={[
          "workspace-tab relative isolate flex min-w-0 items-center",
          tab.id === "thread" ? (visible.length > 1 ? titleLimit : "max-w-80") : "max-w-48",
        ]}
        style:min-width={visible.length > 2 ? `${widths[tabs.indexOf(tab)]}px` : undefined}
        data-active={tab.id === active.id}
        data-tab-id={tab.id}
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab.id === active.id}
          aria-controls="workspace-content"
          aria-label={`${tab.id === "thread" ? threadLabel : tab.name}${statuses[tab.id] ? `, ${statuses[tab.id]}` : ""}${tab.preview ? ", Preview" : ""}${tab.busy ? ", Saving" : tab.error ? `, ${tab.error}` : tab.dirty ? ", Unsaved changes" : ""}${tab.id === "thread" && pending ? `, ${pending} waiting for you` : ""}`}
          tabindex={tab.id === focused || (!visible.some((entry) => entry.id === focused) && tab.id === active.id)
            ? 0
            : -1}
          data-workspace-tab
          data-tab-id={tab.id}
          class={[
            labelLayout,
            "h-full flex-auto rounded-t-lg focus-ring focus-visible:-outline-offset-2",
            tab.id === "thread" ? "px-(--workspace-tab-padding)" : filePadding,
            tab.id === active.id ? "text-zinc-950 dark:text-white" : "text-muted",
          ]}
          onclick={() => view?.select(tab.id)}
          ondblclick={() => view?.keep(tab.id)}
          {@attach tooltip(
            tab.id === "thread" ? threadLabel : [tab.path, statuses[tab.id], tab.error].filter(Boolean).join(" · "),
          )}
        >
          {#if tab.id === "thread"}
            <LiveText text={title} active={titleGenerating} />
            {@render threadMarks(visible.length === 1)}
          {:else}
            {#if tab.busy}<Spinner class="size-4 text-muted" />{:else if tab.error}<Icon
                name="exclamation-triangle"
                tone="inherit"
                class="text-amber-700 dark:text-amber-400"
              />{:else if tab.file}<FileIcon
                path={tab.file}
                class="@max-[16rem]/tabs:hidden"
              />{:else if tab.pullRequest}<PullRequestTabIcon
                id={tab.pullRequest}
                onlabel={(label) => (statuses[tab.id] = label)}
              />{:else if tab.diff}<Icon name="file-diff" />{:else}<Icon
                name={tab.livePreview ? "globe-alt" : "command-line"}
              />{/if}
            <span class={["truncate", tab.preview && "pr-0.5 italic"]}>{tab.name}</span>
          {/if}
        </button>
        {#if tab.id !== "thread"}<button
            type="button"
            aria-label={`Close ${tab.name}`}
            class="workspace-tab-close flex size-6 shrink-0 items-center justify-center rounded text-muted focus-ring hover:bg-zinc-950/5 hover:text-ink @min-[12rem]/tabs:mr-1 dark:hover:bg-white/10"
            data-dirty={tab.dirty}
            onclick={() => onclose(tab.id)}
          >
            {#if tab.dirty}<span aria-hidden="true">●</span>{:else}<Icon name="x-mark" />{/if}
          </button>{/if}
      </div>
    {/each}
  </div>
  {#if hidden.length}
    <DropdownMenu label="More tabs" placement="bottom-start" sheet class="max-w-80">
      {#snippet trigger(props)}<button
          type="button"
          aria-label={moreLabel}
          class={[menuLayout, "relative ml-1 shrink-0 text-muted focus-ring hover:bg-hover hover:text-ink"]}
          {...props}
          {@attach tooltip(moreLabel, { placement: "bottom" })}
        >
          {@render more(hidden.length)}
          {#if hasDirty}<span
              class="absolute top-1 right-0 size-1.5 rounded-full bg-brand-600 dark:bg-brand-400"
              aria-hidden="true"
            ></span>{/if}
        </button>{/snippet}
      {#each hidden as tab (tab.id)}<MenuItem
          description={tab.path === tab.name ? undefined : tab.path}
          onselect={() => {
            view?.select(tab.id);
            void focusActive();
          }}>{tab.name}{tab.dirty ? " · Unsaved changes" : tab.preview ? " · Preview" : ""}</MenuItem
        >{/each}
    </DropdownMenu>
  {/if}
</div>

{#if workspace}
  <WorkspaceCommands {workspace} {title} />
  <WorkspaceClose
    tabs={workspace.closing}
    oncancel={() => (workspace.closing = [])}
    onclose={(save) => workspace.confirmClose(save)}
  />
{/if}

<style>
  .tab-stack::before {
    content: "";
    position: absolute;
    inset: -0.25rem -0.25rem 0.375rem 0.125rem;
    border-top: 1px solid;
    border-right: 1px solid;
    border-top-right-radius: inherit;
  }
  /* Only the active tab is a surface: it rises from the chrome and continues into the content below,
     so its bottom corners curve outwards over the chrome (no border, gap or shadow at the join).
     Inactive tabs are text on the chrome; hover gives them the active tab's shape in the hover shade,
     which sits on the other side of the chrome from the surface, so it never reads as selected. A hairline separates two
     inactive neighbours only. */
  .workspace-tab::before,
  .workspace-tab::after {
    position: absolute;
    z-index: -1;
    content: "";
    pointer-events: none;
  }
  .workspace-tab {
    --tab-radius: 0.5rem;
    --tab-fill: var(--color-surface);
    border-radius: var(--tab-radius) var(--tab-radius) 0 0;
  }
  .workspace-tab[data-active="false"] {
    --tab-fill: var(--color-hover);
    /* The hover fill paints over the separator hairline (a background image) without replacing it. */
    box-shadow: inset 0 0 0 100vmax transparent;
    transition: box-shadow var(--duration-fast) var(--ease-smooth-out);
  }
  .workspace-tab[data-active="false"]:has(button:hover, button:focus-visible) {
    box-shadow: inset 0 0 0 100vmax var(--tab-fill);
  }
  .workspace-tab[data-active="true"] {
    background: var(--tab-fill);
  }
  /* Reverse corners: a 1 px soft edge keeps the curve free of stair-steps at DPR 1 and 2. */
  .workspace-tab::before,
  .workspace-tab::after {
    bottom: 0;
    width: var(--tab-radius);
    height: var(--tab-radius);
    --corner: transparent calc(var(--tab-radius) - 0.5px), var(--tab-fill) calc(var(--tab-radius) + 0.5px);
  }
  .workspace-tab::before {
    right: 100%;
    background: radial-gradient(circle at top left, var(--corner));
  }
  .workspace-tab::after {
    left: 100%;
    background: radial-gradient(circle at top right, var(--corner));
  }
  .workspace-tab[data-active="false"]::before,
  .workspace-tab[data-active="false"]::after {
    opacity: 0;
    transition: opacity var(--duration-fast) var(--ease-smooth-out);
  }
  .workspace-tab[data-active="false"]:has(button:hover, button:focus-visible)::before,
  .workspace-tab[data-active="false"]:has(button:hover, button:focus-visible)::after {
    opacity: 1;
  }
  .workspace-tab[data-active="false"] + .workspace-tab[data-active="false"] {
    background: linear-gradient(var(--color-divider), var(--color-divider)) left center / 1px 1rem no-repeat;
  }
  .workspace-tab[data-active="false"]:has(button:hover, button:focus-visible),
  .workspace-tab[data-active="false"]:has(button:hover, button:focus-visible) + .workspace-tab {
    background-size: 1px 0;
  }
  .workspace-tab button[role="tab"] {
    transition: color var(--duration-fast) var(--ease-smooth-out);
  }
  .workspace-tab[data-active="false"] button[role="tab"]:hover {
    color: var(--color-ink);
  }
  .workspace-tab-close {
    transition: opacity var(--duration-quick) var(--ease-in-out);
  }
  @media (hover: hover) and (pointer: fine) {
    .workspace-tab[data-active="false"]:not(:hover, :focus-within) .workspace-tab-close:not([data-dirty="true"]) {
      opacity: 0;
    }
  }
  :global(:where(html:not([data-motion="full"]))) {
    .workspace-tab,
    .workspace-tab::before,
    .workspace-tab::after,
    .workspace-tab button[role="tab"],
    .workspace-tab-close {
      transition: none;
    }
  }
</style>
