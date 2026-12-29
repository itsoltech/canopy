<script lang="ts">
  import { tick, untrack } from "svelte";
  import { creativeResourcePath, type CreativeSelection } from "@canopy/domain/creative-preview";
  import type { TimelineView } from "@canopy/domain/timeline-view";
  import type { WorkspaceFileTarget } from "@canopy/domain/workspace-file";
  import { workspaceStore } from "#lib/features/workspace/workspace.svelte.ts";
  import { QUOTE_LIMIT_MESSAGE, useQuoteDrafts } from "#lib/features/quotes/quote-drafts.svelte.ts";
  import { toast } from "#lib/shared/ui/toast.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { CreativeSession } from "./creative-session.svelte.ts";
  import { CreativeEditor } from "./creative-editor.svelte.ts";
  import LayerInspector from "./LayerInspector.svelte";
  import { creativeShortcut, focusStudio } from "./creative-shortcuts.ts";
  import CreativeSplit from "./CreativeSplit.svelte";
  import Player from "./Player.svelte";
  import Timeline from "./Timeline.svelte";
  import Versions from "./Versions.svelte";
  import { frameLabel } from "./timeline-scale.ts";

  let {
    target,
    command,
    source,
    oncite,
    onpanel,
  }: {
    target: WorkspaceFileTarget;
    command: TimelineView;
    source?: string | undefined;
    oncite: () => Promise<void>;
    onpanel?: ((view: TimelineView) => void) | undefined;
  } = $props();

  const session = $derived(new CreativeSession(target));
  const editor = $derived(new CreativeEditor(session));

  $effect(() => editor.connect());

  $effect(() => editor.watch());

  const drafts = useQuoteDrafts();
  let player = $state<Player>();
  let timeline = $state<Timeline>();
  const selected = $derived(session.selection);
  const label = $derived(frameLabel(selected ?? { from: session.frame, to: session.frame + 1 }));

  $effect(() => {
    const current = session;

    const stop = workspaceStore.watchFiles((change) => {
      if (change && change.threadId !== current.target.threadId) return;

      if (!change || change.revoked) current.invalidate("File access ended. Reopen this thread to check access.");
      else if (change.checkoutChanged) current.invalidate("The working directory changed. Reopen the preview.");
    });

    return () => {
      stop();
      current.invalidate();
    };
  });

  $effect(() => {
    const current = session;
    const view = command;
    const text = source;
    untrack(() => void open(current, view, text));
  });

  async function open(current: CreativeSession, view: TimelineView, text?: string) {
    const last = current.render;
    await current.open(view, text);

    if (session === current && current.render && last?.src === current.render.src && !current.error) {
      await tick();

      if (current !== session || current.pending) return;
      player?.retry();

      if (view.frame !== undefined) player?.seek(current.frame);
    }
  }

  function select(selection: CreativeSelection) {
    session.selection = selection;
    player?.seek(selection.from);
  }

  async function cite() {
    const preview = session.render?.preview;

    if (!preview) return;
    const { threadId, path } = target;
    const snapshot = creativeResourcePath(path, preview.revision, "manifest");

    const text = [
      `${label} · ${preview.fps} fps`,
      `Revision ${preview.revision}`,
      `Composition ${JSON.stringify(preview.composition)}`,
      `Preview ${JSON.stringify(path)} (zero-based frames, inclusive)`,
      ...(selected?.layer ? [`Layer ${JSON.stringify(selected.layer.name)} (${selected.layer.type})`] : []),
    ].join("\n");

    await oncite();

    const added = drafts.add(threadId, {
      text,
      source: { kind: "file", itemId: "", threadId, author: snapshot, language: "" },
    });

    if (!added)
      toast(
        drafts.accepts(threadId) ? QUOTE_LIMIT_MESSAGE : "The draft is locked. Finish the current question first.",
        { tone: "error" },
      );
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -- Scoped editor keys, with native controls taking precedence. -->
<section
  class="@container/studio flex h-full min-h-0 min-w-0 flex-col overflow-auto bg-surface text-ink focus:outline-none"
  aria-label="Creative preview"
  tabindex="-1"
  {@attach (node) => {
    void command;
    focusStudio(node);
  }}
  onkeydown={(event) => creativeShortcut(event, session, player, timeline)}
  onkeyup={(event) => {
    if (event.key === "Shift") timeline?.release();
  }}
  onfocusout={() => timeline?.release()}
  onpointerdowncapture={(event) => {
    if (event.target instanceof Element)
      event.target.closest<HTMLElement>('[role="separator"]')?.focus({ preventScroll: true });
  }}
  onclick={(event) => {
    if (!event.detail || !(event.target instanceof Element)) return;
    const active = document.activeElement;
    if (
      active === document.body ||
      (active === event.target.closest("button") && !active?.closest("[aria-haspopup], [data-open-creative]"))
    ) {
      const screen = document.fullscreenElement;
      const target =
        screen instanceof HTMLElement && event.currentTarget.contains(screen) ? screen : event.currentTarget;
      target.focus({ preventScroll: true });
    }
  }}
>
  {#if session.error}
    <div role="alert" class="flex shrink-0 items-center gap-2 border-b border-divider p-2 text-sm text-muted">
      <span class="min-w-0 flex-1 wrap-anywhere">{session.error}</span>
      <Button
        size="sm"
        disabled={session.pending}
        onclick={() => session.retryVersion?.() ?? open(session, command, source)}>Retry</Button
      >
    </div>
  {/if}
  {#if session.render}
    {@const render = session.render}
    {@const preview = render.preview}
    <Versions {session} {preview} {editor} {onpanel} />
    <CreativeSplit>
      {#snippet monitor()}
        <Player
          bind:this={player}
          src={render.src}
          {preview}
          frame={session.frame}
          selection={selected}
          onframe={(frame) => (session.frame = frame)}
          onerror={(message) => (session.error = message)}
        />
      {/snippet}
      {#snippet tracks()}
        <Timeline
          bind:this={timeline}
          {preview}
          layers={session.layers}
          layerCount={session.layerCount}
          frame={session.frame}
          selection={selected}
          onseek={(frame) => player?.seek(frame)}
          onselect={select}
          timing={editor.draft?.timing}
          ontime={(from, to) => editor.draft?.setTime(from, to)}
        />
      {/snippet}
    </CreativeSplit>
    {#if session.layerError || preview.layers === "unavailable"}
      <p class="px-3 pt-1 text-sm text-muted sm:text-xs" role="status">
        {session.layerError || "Layer details are unavailable. Select frames on the timeline."}
      </p>
    {/if}
    <LayerInspector {editor} />
    <div class="flex min-h-11 shrink-0 items-center gap-1 border-t border-divider px-2 py-1 text-sm">
      <div class="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 pl-1">
        {#if selected?.layer}<span class="max-w-full truncate font-medium" title={selected.layer.name}
            >{selected.layer.name}</span
          >{/if}
        <span class="min-w-0 truncate text-muted tabular-nums sm:text-xs" title={label}
          >{editor.draft?.timing && editor.draft.dirty ? "In video · " : ""}{label}</span
        >
      </div>
      {#if selected}<IconButton
          size="sm"
          label="Clear selection"
          icon="x-mark"
          onclick={() => (session.selection = undefined)}
        />{/if}
      <Button icon="chat-bubble-left" size="sm" disabled={!drafts.accepts(target.threadId)} onclick={cite}>
        {selected ? "Cite selection" : "Cite frame"}
      </Button>
    </div>
  {:else if session.pending}
    <p role="status" class="p-3 text-sm text-muted">Opening the preview…</p>
  {/if}
</section>
