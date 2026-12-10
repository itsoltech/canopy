<script lang="ts">
  import { onMount, untrack, type Snippet } from "svelte";
  import { botParticipant, type ParticipantView } from "@canopy/domain/bot-chat";
  import type { ui } from "@canopy/contracts";
  import { botList } from "#lib/features/bots/bot-list.svelte.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import type { FeedScrollMemory } from "#lib/shared/ui/virtual/feed-scroll-memory.svelte.ts";
  import VirtualFeed from "#lib/shared/ui/virtual/VirtualFeed.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import DiscussionControls from "./DiscussionControls.svelte";
  import RoomActivity from "./RoomActivity.svelte";
  import RoomEntry from "./RoomEntry.svelte";
  import { type RoomHistory } from "./room-history.svelte.ts";
  import { roomAuthor } from "@canopy/client-state/room-members";
  import { liveWork, settledWork, type LiveWork } from "@canopy/client-state/room-activity";
  import { replyTarget, requestCaption } from "./room-view.ts";
  import type { Control } from "./api.ts";

  let {
    history,
    headerHeight,
    questions,
    footer,
    busy,
    onreply,
    oncontrol,
  }: {
    history: RoomHistory;
    headerHeight: number;
    questions: ui.BotRoomEntry[];
    footer: Snippet;
    busy: boolean;
    onreply: (entry: ui.BotRoomEntry) => void;
    oncontrol: (input: Control) => void;
  } = $props();

  /** A message, or the work still in progress on one request. Work follows the messages: replies land there. */
  type Row =
    | { id: string; entry: ui.BotRoomEntry; work?: undefined }
    | { id: string; entry?: undefined; work: LiveWork };

  let feed: ReturnType<typeof VirtualFeed<Row>> | undefined = $state();
  const overview = useOverview();
  const view = $derived(history.view);
  const messages = $derived(view?.entries ?? []);
  const live = $derived(view ? liveWork(view) : []);

  const rows = $derived<Row[]>([
    ...messages.map((entry) => ({ id: entry.id, entry })),
    ...live.map((work) => ({ id: "work-" + work.discussion.id, work })),
  ]);

  const room = $derived(view?.room);
  const entries = $derived(new Map(messages.map((item) => [item.id, item])));
  const discussions = $derived(new Map(view?.discussions.map((item) => [item.id, item])));
  const lastInDiscussion = $derived(new Map(messages.map((entry) => [entry.discussionId, entry.id])));
  const directory = $derived(new Map(botList.list.map((bot) => [bot.id, botParticipant(bot)])));
  const author = (id: string) => (room ? roomAuthor(id, room, botList.list) : id);
  const participant = (id: string): ParticipantView => ({ kind: "bot", id, ...directory.get(id), name: author(id) });

  function sender(entry: ui.BotRoomEntry): ParticipantView | undefined {
    if (entry.kind === "workspace_report") return { id: "gateway", kind: "user", name: "Canopy" };

    return entry.authorBotId ? participant(entry.authorBotId) : undefined;
  }

  const workspaces = $derived(
    new Map(
      overview.ownProjects.flatMap((project) =>
        project.workspaces.map(
          (workspace) => [workspace.id, `${project.name} · ${workspace.label || workspace.rootPath}`] as const,
        ),
      ),
    ),
  );

  function caption(discussion: ui.BotRoomDiscussion) {
    return requestCaption(discussion, author, workspaces.get(discussion.workspaceId));
  }

  // Replies land above the work still in progress and fade in there. Earlier history loaded above does not.
  let shownThrough = 0n;

  $effect(() => {
    shownThrough = messages.at(-1)?.sequence ?? 0n;
  });

  const inserted = (row: Row) => (row.entry && row.entry.sequence > shownThrough ? "unfold" : undefined);

  const linkedEntry = () => (location.hash.startsWith("#entry-") ? location.hash.slice(7) : "");
  const initialEntry = linkedEntry();
  let positioned = $state(!initialEntry);

  // The feed measures the target window before focusing a fragment from the initial URL.
  const scrollMemory: FeedScrollMemory | undefined = initialEntry
    ? {
        initial: {
          mode: "anchor",
          key: initialEntry,
          get offset() {
            return -headerHeight;
          },
        },
        save() {},
      }
    : undefined;

  let pending = $state("");
  let searched = $state("");
  let missing = $state(false);

  function followHash() {
    pending = linkedEntry();
    searched = "";
    missing = false;
  }

  function followLinks(node: HTMLElement) {
    // A native fragment can point to an unmounted row. Resolve it through the feed even on a repeated click.
    const click = (event: MouseEvent) => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;

      const link =
        event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href^="#entry-"]') : null;

      if (!link) return;
      event.preventDefault();

      if (location.hash === link.hash) followHash();
      else location.hash = link.hash;
    };

    node.addEventListener("click", click);

    return () => node.removeEventListener("click", click);
  }

  onMount(followHash);

  $effect(() => {
    if (!pending || !view || !feed || history.loading || history.error) return;

    if (entries.has(pending)) {
      if (!positioned) return;
      void feed.reveal(pending);
      pending = "";
    } else if (view.nextBeforeSequence !== undefined && searched !== pending) {
      searched = pending;
      void untrack(() => history.refresh(false, pending));
    } else {
      missing = true;
      pending = "";
    }
  });

  export function followLatest() {
    feed?.jumpToLatest();
  }
</script>

<svelte:window onhashchange={followHash} />

<div class="relative min-h-0 flex-1" {@attach followLinks}>
  <VirtualFeed
    bind:this={feed}
    {rows}
    key={(item) => item.id}
    group={(item) => item.entry?.kind ?? "work"}
    estimate={() => 112}
    label="Group conversation"
    busy={history.loading}
    loading={!view && !history.error}
    {footer}
    {inserted}
    {scrollMemory}
    onready={() => (positioned = true)}
  >
    {#snippet top()}
      {#if view?.nextBeforeSequence !== undefined}
        <div class="flex justify-center py-2">
          <Button variant="ghost" size="sm" disabled={history.loading} onclick={() => history.refresh(true)}
            >Load earlier messages</Button
          >
        </div>
      {/if}
    {/snippet}
    {#snippet placeholder()}
      {#if !history.error}
        <p role="status" class="py-8 text-center text-sm text-muted">{room ? "No messages yet" : "Loading group…"}</p>
      {/if}
    {/snippet}
    {#snippet row(row: Row, index: number)}
      {@const item = row.entry}
      {#if room && view && row.work}
        <RoomActivity
          work={row.work}
          {questions}
          linked={live.length > 1 || messages.at(-1)?.discussionId !== row.work.discussion.id}
          request={entries.get(row.work.discussion.id)}
          {participant}
          {author}
          {busy}
          {oncontrol}
        />
      {:else if room && view && item}
        {@const discussion = discussions.get(item.discussionId)}
        {@const jobs = view.assignments.filter((job) => job.discussionId === item.discussionId)}
        {@const job = jobs.find(
          (j) =>
            j.entryId === item.id ||
            (entries.get(j.entryId)?.kind === "correction" && entries.get(j.entryId)?.quoteEntryId === item.id),
        )}
        {@const settled =
          discussion && lastInDiscussion.get(discussion.id) === item.id
            ? settledWork(room, discussion, jobs)
            : undefined}
        <div class="min-w-0 pt-3">
          {#if messages[index - 1]?.epoch !== item.epoch && (index > 0 || item.epoch !== room.epoch)}
            <p class="py-3 text-center text-xs text-muted">
              {item.epoch === room.epoch ? "Current membership" : "Previous membership · group " + item.epoch}
            </p>
          {/if}
          <RoomEntry
            entry={item}
            replyId={replyTarget(item, messages[index - 1])}
            {room}
            {entries}
            sender={sender(item)}
            {author}
            {job}
            caption={discussion?.id === item.id ? caption(discussion) : ""}
            awaitingAnswer={questions.some((q) => q.id === item.id)}
            findings={view.findings.filter((f) => f.originalEntryId === item.id)}
            {busy}
            {onreply}
            {oncontrol}
          />
          {#if discussion && settled && (settled.missed.length || settled.retry || settled.refresh)}
            <DiscussionControls
              {room}
              {discussion}
              missed={settled.missed}
              retry={settled.retry}
              refresh={settled.refresh}
              {entries}
              {participant}
              {author}
              {busy}
              {oncontrol}
            />
          {/if}
        </div>
      {/if}
    {/snippet}
  </VirtualFeed>
  {#if missing}
    <div class="absolute inset-x-4 top-[calc(var(--feed-header-height,0px)+--spacing(1))] z-10 mx-auto w-fit">
      <Alert
        >The linked message is unavailable.{#snippet actions()}<Button size="xs" onclick={() => (missing = false)}
            >Dismiss</Button
          >{/snippet}</Alert
      >
    </div>
  {/if}
</div>
