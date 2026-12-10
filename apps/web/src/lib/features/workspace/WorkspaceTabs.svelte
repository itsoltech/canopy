<script lang="ts">
  import { tick } from "svelte";
  import { tabName, tabPath, tabDirty } from "@canopy/domain/workspace-modules";
  import PullRequestTabIcon from "#lib/features/github/PullRequestTabIcon.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import FileIcon from "#lib/shared/ui/FileIcon.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import LiveText from "#lib/shared/ui/LiveText.svelte";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import { workspaceVersion } from "./workspace.svelte.ts";
  import type { ThreadWorkspace } from "./thread-workspace.svelte.ts";
  import WorkspaceClose from "./WorkspaceClose.svelte";
  import WorkspaceCommands from "./WorkspaceCommands.svelte";

  let {
    state: workspace,
    title,
    titleGenerating = false,
    working = false,
    pending = 0,
    class: className = "",
  }: {
    state?: ThreadWorkspace;
    title: string;
    titleGenerating?: boolean;
    working?: boolean;
    pending?: number;
    class?: string;
  } = $props();

  const view = $derived(workspace?.view);
  const onclose = (id: string) => workspace?.close(id);
  let width = $state(0);
  let threadWidth = $state(0);
  let root = $state<HTMLDivElement>();
  let focused = $state("thread");
  const revision = $derived(workspaceVersion());

  /** A pull request tab's state and checks in words, reported by its icon. */
  let statuses = $state<Record<string, string>>({});

  interface TabRow {
    id: string;
    name: string;
    path: string;
    preview: boolean;
    dirty: boolean;
    busy: boolean;
    error: string;
    file?: string | undefined;
    pullRequest?: string | undefined;
    livePreview?: boolean;
    diff?: boolean | undefined;
  }

  const tabs = $derived.by((): TabRow[] => {
    void revision;

    return [
      { id: "thread", name: title, path: "", preview: false, dirty: false, busy: false, error: "" },
      ...(view?.tabs ?? []).map((tab) => ({
        id: tab.id,
        name: tabName(tab),
        path: tabPath(tab),
        preview: tab.preview,
        dirty: tabDirty(tab),
        busy: tab.kind === "file" && tab.document.busy,
        error: tab.kind === "file" ? tab.document.error : "",
        livePreview: tab.kind === "module" && tab.module === "preview",
        file: tab.kind === "file" ? tab.document.path : undefined,
        pullRequest: tab.kind === "module" && tab.module === "pull-requests" ? tab.resource : undefined,
        diff: tab.kind === "module" && tab.module === "diff",
      })),
    ];
  });

  const active = $derived(tabs.find((tab) => tab.id === (view?.active ?? "thread")) ?? tabs[0]!);

  $effect(() => {
    focused = active.id;
  });

  const rem = $derived(workspace?.rem ?? 16);

  // Reserve the measured title and overflow chip before adding files at their maximum width (12 rem).
  // The active file stays visible even in a narrower slot, where its name truncates.
  const room = $derived(Math.max(0, Math.floor(((width - threadWidth) / rem - 3.75) / 12.125)));

  function measureThread(node: HTMLElement) {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) threadWidth = Math.round(entry.contentRect.width);
    });

    observer.observe(node);

    return () => observer.disconnect();
  }

  const shown = $derived.by(() => {
    const files = tabs.slice(1);
    const at = files.findIndex((tab) => tab.id === active.id);
    const count = Math.max(at >= 0 ? 1 : 0, Math.min(room, files.length));
    const start = Math.max(0, Math.min(at, files.length - count));

    return files.slice(start, start + count);
  });

  const visible = $derived([tabs[0]!, ...shown]);
  const hidden = $derived(tabs.slice(1).filter((tab) => !shown.includes(tab)));

  async function select(id: string) {
    view?.select(id);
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

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  bind:this={root}
  bind:contentRect={null, (rect: DOMRectReadOnly) => (width = Math.round(rect.width))}
  class={["density-chrome relative flex h-full min-w-0 items-center gap-1", className]}
  onkeydown={keydown}
  onmousedown={middleClick}
  onauxclick={middleClick}
>
  <div role="tablist" aria-label="Workspace tabs" class="flex h-full min-w-0 flex-1">
    {#each visible as tab (tab.id)}
      <div
        class={[
          "workspace-tab relative isolate flex min-w-0 items-center",
          tab.id === "thread"
            ? shown.length
              ? "max-w-[min(20rem,50%)] shrink-0"
              : "max-w-80"
            : tab.id === active.id
              ? "max-w-48 shrink"
              : "max-w-48 shrink-100000",
        ]}
        data-active={tab.id === active.id}
        data-tab-id={tab.id}
        {@attach tab.id === "thread" ? measureThread : undefined}
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab.id === active.id}
          aria-controls="workspace-content"
          aria-label={`${tab.name}${statuses[tab.id] ? `, ${statuses[tab.id]}` : ""}${tab.preview ? ", Preview" : ""}${tab.busy ? ", Saving" : tab.error ? `, ${tab.error}` : tab.dirty ? ", Unsaved changes" : ""}${tab.id === "thread" && pending ? `, ${pending} waiting for you` : ""}`}
          tabindex={tab.id === focused || (!visible.some((entry) => entry.id === focused) && tab.id === active.id)
            ? 0
            : -1}
          data-workspace-tab
          data-tab-id={tab.id}
          class={[
            "flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-t-lg text-sm focus-ring -outline-offset-2",
            tab.id === "thread"
              ? "px-(--workspace-tab-padding)"
              : "pr-(--workspace-tab-inset) pl-(--workspace-tab-padding)",
            tab.id === active.id ? "text-zinc-950 dark:text-white" : "text-muted",
          ]}
          onclick={() => view?.select(tab.id)}
          ondblclick={() => view?.keep(tab.id)}
          {@attach tooltip(
            tab.id === "thread" ? title : [tab.path, statuses[tab.id], tab.error].filter(Boolean).join(" · "),
          )}
        >
          {#if tab.id === "thread"}
            <LiveText text={title} active={titleGenerating} />
            <span class="min-w-3 shrink-0 text-brand-600 tabular-nums dark:text-brand-400"
              >{pending || (working ? "•" : "")}</span
            >
          {:else}
            {#if tab.busy}<Spinner class="size-4 text-muted" />{:else if tab.error}<Icon
                name="exclamation-triangle"
                tone="inherit"
                class="text-amber-700 dark:text-amber-400"
              />{:else if tab.file}<FileIcon path={tab.file} />{:else if tab.pullRequest}<PullRequestTabIcon
                id={tab.pullRequest}
                onlabel={(label) => (statuses[tab.id] = label)}
              />{:else if tab.diff}<Icon name="arrows-right-left" />{:else}<Icon
                name={tab.livePreview ? "globe-alt" : "command-line"}
              />{/if}
            <span class={["truncate", tab.preview && "pr-0.5 italic"]}>{tab.name}</span>
          {/if}
        </button>
        {#if tab.id !== "thread"}<button
            type="button"
            aria-label={`Close ${tab.name}`}
            class="workspace-tab-close mr-1 flex size-6 shrink-0 items-center justify-center rounded text-muted focus-ring hover:bg-zinc-950/5 hover:text-ink dark:hover:bg-white/10"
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
          aria-label={`${hidden.length} more ${hidden.length === 1 ? "tab" : "tabs"}${hidden.some((tab) => tab.dirty) ? ", Unsaved changes" : ""}`}
          class="workspace-overflow flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-sm text-muted tabular-nums focus-ring hover:bg-hover sm:text-xs"
          {...props}
          >+{hidden.length}{#if hidden.some((tab) => tab.dirty)}<span aria-hidden="true">●</span>{/if}</button
        >{/snippet}
      {#each hidden as tab (tab.id)}<MenuItem description={tab.path} onselect={() => void select(tab.id)}
          >{tab.name}{tab.dirty ? " · Unsaved changes" : tab.preview ? " · Preview" : ""}</MenuItem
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
  /* Only the active tab is a surface: it rises from the chrome and continues into the content below,
     so its bottom corners curve outwards over the chrome (no border, gap or shadow at the join).
     Inactive tabs are text on the chrome; hover gives them the active tab's shape in the hover shade,
     which sits on the other side of the chrome from the surface, so it never reads as selected. A hairline separates two
     inactive neighbours only. */
  .workspace-tab {
    --tab-radius: 0.5rem;
  }
  .workspace-tab::before,
  .workspace-tab::after {
    position: absolute;
    z-index: -1;
    content: "";
    pointer-events: none;
  }
  .workspace-tab {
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
  .workspace-overflow {
    margin-inline-start: 0.5rem;
    margin-inline-end: 0.25rem;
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
