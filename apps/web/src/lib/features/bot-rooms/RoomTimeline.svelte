<script lang="ts">
  import { onMount, untrack, type Snippet } from "svelte";
  import { botParticipant, type ParticipantView } from "@canopy/domain/bot-chat";
  import type { ui } from "@canopy/contracts";
  import { botList } from "#lib/features/bots/bot-list.svelte.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import VirtualFeed from "#lib/shared/ui/virtual/VirtualFeed.svelte";
  import DiscussionControls from "./DiscussionControls.svelte";
  import RoomEntry from "./RoomEntry.svelte";
  import { type RoomHistory } from "./room-history.svelte.ts";
  import { roomAuthor } from "./members.ts";
  import { replyTarget, responseFormat, roomStatus } from "./room-view.ts";
  import type { Control } from "./api.ts";

  let {
    history,
    questions,
    footer,
    busy,
    onreply,
    oncontrol,
  }: {
    history: RoomHistory;
    questions: ui.BotRoomEntry[];
    footer: Snippet;
    busy: boolean;
    onreply: (entry: ui.BotRoomEntry) => void;
    oncontrol: (input: Control) => void;
  } = $props();

  let feed: ReturnType<typeof VirtualFeed<ui.BotRoomEntry>> | undefined = $state();
  const view = $derived(history.view);
  const rows = $derived(view?.entries ?? []);
  const room = $derived(view?.room);
  const entries = $derived(new Map(rows.map((item) => [item.id, item])));
  const discussions = $derived(new Map(view?.discussions.map((item) => [item.id, item])));

  const firstInDiscussion = $derived.by(() => {
    const first = new Map<string, string>();

    for (const entry of rows) {
      if (entry.discussionId && !first.has(entry.discussionId)) first.set(entry.discussionId, entry.id);
    }

    return first;
  });

  const directory = $derived(new Map(botList.list.map((bot) => [bot.id, botParticipant(bot)])));
  const author = (id: string) => (room ? roomAuthor(id, room, botList.list) : id);

  function sender(entry: ui.BotRoomEntry): ParticipantView | undefined {
    if (entry.kind === "workspace_report") return { id: "gateway", kind: "user", name: "Canopy" };

    if (!entry.authorBotId) return undefined;

    return { kind: "bot", id: entry.authorBotId, ...directory.get(entry.authorBotId), name: author(entry.authorBotId) };
  }

  let pending = $state("");
  let searched = $state("");
  let missing = $state(false);

  function followHash() {
    pending = location.hash.startsWith("#entry-") ? location.hash.slice(7) : "";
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
    group={(item) => item.kind}
    estimate={() => 112}
    label="Room conversation"
    busy={history.loading}
    loading={!view && !history.error}
    {footer}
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
        <p role="status" class="py-8 text-center text-sm text-muted">{room ? "No messages yet" : "Loading room…"}</p>
      {/if}
    {/snippet}
    {#snippet row(item: ui.BotRoomEntry, index: number)}
      {#if room && view}
        {@const discussion = discussions.get(item.discussionId)}
        {@const jobs = view.assignments.filter((job) => job.discussionId === item.discussionId)}
        {@const job = jobs.find(
          (j) =>
            j.entryId === item.id ||
            (entries.get(j.entryId)?.kind === "correction" && entries.get(j.entryId)?.quoteEntryId === item.id),
        )}
        <div class="min-w-0 pt-3">
          {#if rows[index - 1]?.epoch !== item.epoch && (index > 0 || item.epoch !== room.epoch)}
            <p class="py-3 text-center text-xs text-muted">
              {item.epoch === room.epoch ? "Current membership" : "Previous membership · group " + item.epoch}
            </p>
          {/if}
          <RoomEntry
            entry={item}
            replyId={replyTarget(item, rows[index - 1])}
            {room}
            {entries}
            sender={sender(item)}
            {author}
            {job}
            awaitingAnswer={questions.some((q) => q.id === item.id)}
            findings={view.findings.filter((f) => f.originalEntryId === item.id)}
            {busy}
            {onreply}
            {oncontrol}
          />
          {#if discussion && firstInDiscussion.get(discussion.id) === item.id}
            <Disclosure
              remember="discussion"
              class={["mt-1 w-fit max-w-full rounded-lg", item.authorBotId ? "ms-9" : "ms-auto"]}
              summaryClass="px-2 py-1 text-xs text-muted hover:text-ink"
            >
              {#snippet summary()}{responseFormat(discussion.mode)} · {roomStatus(discussion.status)[0]}{/snippet}
              <div class="max-w-sm px-2 py-2">
                <DiscussionControls {room} {discussion} {questions} {jobs} {entries} {author} {busy} {oncontrol} />
              </div>
            </Disclosure>
          {/if}
        </div>
      {/if}
    {/snippet}
  </VirtualFeed>
  {#if missing}
    <div class="absolute inset-x-4 top-1 z-10 mx-auto w-fit">
      <Alert
        >The linked message is unavailable.{#snippet actions()}<Button size="xs" onclick={() => (missing = false)}
            >Dismiss</Button
          >{/snippet}</Alert
      >
    </div>
  {/if}
</div>
