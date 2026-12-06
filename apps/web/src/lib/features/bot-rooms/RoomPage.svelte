<script lang="ts">
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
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
  import RoomTimeline from "./RoomTimeline.svelte";
  import RoomComposer from "./RoomComposer.svelte";
  import RoomEditor from "./RoomEditor.svelte";
  import FinishPolicy from "./FinishPolicy.svelte";
  import { RoomHistory } from "./room-history.svelte.ts";
  import { memberLabel } from "@canopy/client-state/room-members";
  import { waitingQuestions } from "./room-view.ts";
  import { controlRoom, retryKey, type Control } from "./api.ts";

  let { roomId }: { roomId: string } = $props();
  const history = new RoomHistory(untrack(() => roomId));
  const overview = useOverview();
  const room = $derived(history.view?.room);
  const project = $derived(overview.project(room?.projectId ?? ""));
  const questions = $derived(history.view ? waitingQuestions(history.view) : []);
  let composer = $state<RoomComposer>();
  let timeline = $state<RoomTimeline>();
  let key = retryKey();
  let edit = $state(false);
  let policy = $state(false);
  let confirm = $state(false);
  let destructive = $state<Control>();
  let quote = $state.raw<ui.BotRoomEntry>();
  let busy = $state(false);
  let error = $state("");
  let editEpoch = $state(0);

  usePageTitle(() => [room?.name, project?.name]);

  $effect(() => botList.use());

  const capabilities = useGatewayCapabilities();

  $effect(() => untrack(() => history.follow(() => capabilities?.methods?.includes("GetBotRoomActivity") === true)));

  function message(origin: ui.BotRoomEntry) {
    quote = origin;
    composer?.focus();
  }

  async function sent(view: ui.BotRoomView) {
    history.apply(view);
    await tick();
    timeline?.followLatest();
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
    if (room && editEpoch && room.epoch !== editEpoch && confirm) {
      confirm = false;
      error = "Room membership or history changed. Review the room before continuing.";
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

<div
  class="flex h-full min-h-0 min-w-0 flex-col bg-canvas [--feed-backdrop:var(--color-canvas)] [--feed-column-width:var(--bot-chat-width)]"
>
  <TopBar>
    {#if room}<li class="max-w-[45%] min-w-0 truncate">
        <a
          href={`/settings/projects/${room.projectId}#topic-rooms`}
          title={project?.name}
          class="rounded focus-ring hover:underline">{project?.name ?? "Project rooms"}</a
        >
      </li>
      <li aria-hidden="true">/</li>{/if}
    <li class="max-w-[72%] min-w-0 shrink-0" aria-current="page">
      <h1 class="truncate font-medium" title={room?.name}>{room?.name ?? "Room"}</h1>
    </li>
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
  {#if history.error}<Alert tone="error"
      >{history.error}{#snippet actions()}<Button size="sm" disabled={history.loading} onclick={() => history.refresh()}
          >Retry</Button
        >{/snippet}</Alert
    >{/if}
  {#if error && !confirm}<Alert tone="error">{error}</Alert>{/if}
  {#if room}
    {@const members = ["You", ...room.members.map((m) => memberLabel(m, room.members))].join(", ")}
    <div class="flex shrink-0 items-center gap-2 border-b border-divider px-4 pb-2 text-sm text-muted sm:px-6">
      <p class="min-w-0 truncate" title={members}>{members}</p>
      {#if room.archived}<Badge>Archived</Badge>{/if}
    </div>
  {/if}
  <RoomTimeline bind:this={timeline} {history} {questions} {busy} onreply={message} oncontrol={request}>
    {#snippet footer()}
      {#if room && !room.archived}
        <RoomComposer
          bind:this={composer}
          {room}
          {project}
          bind:quote
          answerAvailable={!!quote && questions.some((q) => q.id === quote?.id)}
          onsent={sent}
        />
      {/if}
    {/snippet}
  </RoomTimeline>
  {#if room && !room.archived}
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
