<script lang="ts">
  import { tick, untrack } from "svelte";
  import type { ui } from "@canopy/contracts";
  import { usePageTitle } from "#lib/page-title.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { botList } from "#lib/features/bots/bot-list.svelte.ts";
  import TopBar from "#lib/features/navigation/TopBar.svelte";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import SnapshotSources from "./SnapshotSources.svelte";
  import RoomComposer from "./RoomComposer.svelte";
  import RoomEditor from "./RoomEditor.svelte";
  import RoomEntry from "./RoomEntry.svelte";
  import DiscussionControls from "./DiscussionControls.svelte";
  import FinishPolicy from "./FinishPolicy.svelte";
  import { RoomHistory } from "./room-history.svelte.ts";
  import { memberLabel, roomAuthor } from "./members.ts";
  import { responseFormat, threadEntries, unansweredQuestions } from "./room-view.ts";
  import { controlRoom, retryKey, type Control } from "./api.ts";

  let { roomId }: { roomId: string } = $props();
  const history = new RoomHistory(untrack(() => roomId));
  const overview = useOverview();
  const room = $derived(history.view?.room);
  const project = $derived(overview.project(room?.projectId ?? ""));
  const groups = $derived(threadEntries(history.view?.entries ?? []));
  const entries = $derived(new Map(history.view?.entries.map((item) => [item.id, item])));
  const questions = $derived(unansweredQuestions(history.view?.entries ?? []));
  const discussions = $derived(new Map(history.view?.discussions.map((item) => [item.id, item])));
  let key = retryKey();
  let compose = $state(false);
  let edit = $state(false);
  let policy = $state(false);
  let confirm = $state(false);
  let destructive = $state<Control>();
  let quote = $state.raw<ui.BotRoomEntry>();
  let scroller = $state<HTMLElement>();
  let lastShown = "";
  const lastEntry = $derived(history.view?.entries.at(-1)?.id);

  $effect.pre(() => {
    const pane = scroller;
    const latest = lastEntry;

    if (!pane || !latest || latest === lastShown) return;
    const pinned = !lastShown || pane.scrollHeight - pane.clientHeight - pane.scrollTop < 50;
    lastShown = latest;

    if (pinned && !location.hash)
      void tick().then(() => {
        pane.scrollTop = pane.scrollHeight;
      });
  });

  let busy = $state(false);
  let error = $state("");
  let editEpoch = $state(0);

  usePageTitle(() => [room?.name, project?.name]);

  $effect(() => botList.use());

  $effect(() => untrack(() => history.follow()));

  function author(id: string) {
    return room ? roomAuthor(id, room, botList.list) : id;
  }

  function message(origin?: ui.BotRoomEntry) {
    quote = origin;
    editEpoch = room?.epoch ?? 0;
    compose = true;
  }

  function request(input: Control) {
    if (["reset", "archive", "revoke_material"].includes(input.action)) {
      destructive = input;
      editEpoch = room?.epoch ?? 0;
      confirm = true;
    } else void control(input);
  }

  async function control(input: Control) {
    if (busy || !room) return;
    busy = true;
    error = "";

    try {
      history.apply(await controlRoom(room, input, key));
      key = retryKey();
      confirm = false;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Could not update this room. Try again.";
    } finally {
      busy = false;
    }
  }

  $effect(() => {
    if (room && editEpoch && room.epoch !== editEpoch && (compose || confirm)) {
      compose = confirm = false;
      error = "Room membership or history changed. Review the current members before posting.";
    }
  });

  const destructiveLabel = $derived(
    destructive?.action === "archive"
      ? "Archive room"
      : destructive?.action === "reset"
        ? "Reset room"
        : "Revoke access",
  );
</script>

<div class="flex h-full min-w-0 flex-col">
  <TopBar>
    {#if room}<li class="max-w-[45%] truncate">
        <a href={`/settings/projects/${room.projectId}#topic-rooms`} class="rounded focus-ring hover:underline"
          >{project?.name ?? "Project rooms"}</a
        >
      </li>
      <li aria-hidden="true">/</li>{/if}
    <li class="truncate font-medium" aria-current="page">{room?.name ?? "Room"}</li>
    {#snippet actions()}
      {#if room && !room.archived}
        <DropdownMenu label="Room settings" placement="bottom-end">
          {#snippet trigger(props)}<IconButton {...props} icon="ellipsis-horizontal" label="Room settings" />{/snippet}
          <MenuItem onselect={() => (edit = true)}>Edit room</MenuItem>
          <MenuItem onselect={() => (policy = true)}>Change finish check</MenuItem>
          <MenuItem onselect={() => request({ action: "reset" })}>Reset room</MenuItem>
          <MenuItem onselect={() => request({ action: "archive" })}>Archive room</MenuItem>
        </DropdownMenu>
      {/if}
    {/snippet}
  </TopBar>
  <div class="min-h-0 flex-1 overflow-y-auto" bind:this={scroller}>
    <div class="mx-auto grid w-full max-w-3xl gap-5 px-4 pt-3 pb-6 sm:px-7">
      {#if history.error}<Alert tone="error"
          >{history.error}{#snippet actions()}<Button
              size="sm"
              disabled={history.loading}
              onclick={() => history.refresh()}>Retry</Button
            >{/snippet}</Alert
        >{/if}
      {#if error && !confirm}<Alert tone="error">{error}</Alert>{/if}
      {#if room && history.view}
        <header class="grid gap-1">
          <h1 class="text-xl font-semibold text-pretty wrap-anywhere">{room.name}</h1>
          <p class="text-sm wrap-anywhere text-muted">
            {room.members.length ? room.members.map((m) => memberLabel(m, room.members)).join(", ") : "No members"}
          </p>
          {#if room.archived}<div><Badge>Archived</Badge></div>{/if}
        </header>
        {#if history.view.nextBeforeSequence !== undefined}<div>
            <Button size="sm" loading={history.loading} onclick={() => history.refresh(true)}
              >Load earlier messages</Button
            >
          </div>{/if}
        {#each groups as [groupId, items] (groupId)}
          {@const d = discussions.get(groupId)}
          {@const jobs = history.view.assignments.filter((j) => j.discussionId === groupId)}
          <section class="grid min-w-0 gap-4 rounded-xl border border-divider bg-surface p-4 sm:p-5">
            {#if items[0] && items[0].epoch !== room.epoch}<p class="text-xs font-medium text-muted">
                Previous membership · group {items[0].epoch}
              </p>{/if}
            {#each items as item (item.id)}
              {@const job = jobs.find(
                (j) =>
                  j.entryId === item.id ||
                  (entries.get(j.entryId)?.kind === "correction" && entries.get(j.entryId)?.quoteEntryId === item.id),
              )}
              <div class={["min-w-0", item.authorBotId && "border-s-2 border-divider ps-3"]}>
                <RoomEntry
                  entry={item}
                  {room}
                  {author}
                  quoted={entries.get(item.quoteEntryId)}
                  format={item.id === d?.id ? responseFormat(d.mode) : undefined}
                  role={job?.role}
                  late={item.afterCollectionClosed}
                  awaitingAnswer={item.kind === "question_to_owner" &&
                    d?.status === "collecting" &&
                    jobs.some((j) => j.botId === item.authorBotId && j.role === "consult" && j.status === "running") &&
                    questions.some((q) => q.id === item.id)}
                  findings={history.view.findings.filter((f) => f.originalEntryId === item.id)}
                  {busy}
                  onreply={message}
                  oncontrol={request}
                />
                {#if job?.role === "synthesis" && job.snapshotRevision && item.kind !== "correction"}
                  <SnapshotSources
                    label="Sources for this synthesis"
                    revision={job.snapshotRevision}
                    sources={job.sources}
                    missing={job.missingBotIds}
                    {entries}
                    {author}
                  />
                {/if}
              </div>
            {/each}
            {#if d}<DiscussionControls
                {room}
                discussion={d}
                {questions}
                {jobs}
                {entries}
                {author}
                {busy}
                oncontrol={request}
              />{/if}
          </section>
        {:else}
          <div class="py-12 text-center">
            <h2 class="font-semibold">No messages yet</h2>
            {#if !room.archived}<p class="mt-1 text-sm text-muted">
                Post a note or choose which bots should reply.
              </p>{/if}
          </div>
        {/each}
      {:else if !history.error}<p role="status" class="text-sm text-muted">Loading room…</p>{/if}
    </div>
  </div>
  {#if room && !room.archived}
    <footer class="border-t border-divider bg-surface px-4 py-3">
      <div class="mx-auto flex max-w-3xl justify-end">
        <Button icon="pencil-square" variant="primary" onclick={() => message()}>Post to room</Button>
      </div>
    </footer>
    <RoomComposer {room} {project} {quote} bind:open={compose} onsent={(view) => history.apply(view)} />
    <RoomEditor {room} projectId={room.projectId} bind:open={edit} onsaved={(view) => history.apply(view)} />
    <Dialog bind:open={policy} title="Room finish check"
      ><FinishPolicy kind="room" id={room.id} projectId={room.projectId} /></Dialog
    >
    <Dialog bind:open={confirm} title={destructiveLabel} dismissible={!busy}>
      <div class="grid gap-4">
        <p class="text-sm">
          {destructive?.action === "archive"
            ? "Current work stops. You can still read this room after archiving it."
            : destructive?.action === "reset"
              ? "Current work stops and bots start with an empty history. You can still read earlier messages."
              : "Bots will lose access to this material. Anything already shared may remain in their replies."}
        </p>
        {#if error}<Alert tone="error">{error}</Alert>{/if}
        <DialogActions
          ><Button disabled={busy} onclick={() => (confirm = false)}>Cancel</Button><Button
            variant="danger"
            loading={busy}
            onclick={() => destructive && control(destructive)}>{destructiveLabel}</Button
          ></DialogActions
        >
      </div>
    </Dialog>
  {/if}
</div>
