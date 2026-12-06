<script lang="ts">
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { tick, untrack } from "svelte";
  import type { ui } from "@canopy/contracts";
  import { usePageTitle } from "#lib/page-title.svelte.ts";
  import { botList } from "#lib/features/bots/bot-list.svelte.ts";
  import GatewayConnectionBanner from "#lib/features/navigation/GatewayConnectionBanner.svelte";
  import RoomHeader from "./RoomHeader.svelte";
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
  import { waitingQuestions } from "./room-view.ts";
  import { controlRoom, retryKey, type Control } from "./api.ts";

  let { roomId }: { roomId: string } = $props();
  const history = new RoomHistory(untrack(() => roomId));
  const room = $derived(history.view?.room);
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
  let headerHeight = $state(0);
  let editEpoch = $state(0);

  usePageTitle(() => [room?.name]);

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
      error = cause instanceof Error ? cause.message : "Could not update this group. Try again.";
    } finally {
      busy = false;
    }
  }

  $effect(() => {
    if (room && editEpoch && room.epoch !== editEpoch && confirm) {
      confirm = false;
      error = "Group membership or history changed. Review the group before continuing.";
    }
  });

  const destructiveLabel = $derived(
    destructive?.action === "archive"
      ? "Archive group"
      : destructive?.action === "reset"
        ? "Reset group"
        : "Revoke access",
  );
</script>

<div
  style:--feed-header-height={`${headerHeight}px`}
  class="relative flex h-full min-h-0 min-w-0 flex-col bg-canvas [--feed-backdrop:var(--color-canvas)] [--feed-column-width:var(--bot-chat-width)]"
>
  <div class="absolute inset-x-0 top-0 z-20" bind:clientHeight={headerHeight}>
    <RoomHeader {room} onedit={capabilities?.independentBotGroups ? () => (edit = true) : undefined}>
      {#snippet actions()}
        {#if room && !room.archived}
          <DropdownMenu label="Group settings" placement="bottom-end">
            {#snippet trigger(props)}<IconButton
                {...props}
                icon="ellipsis-horizontal"
                label="Group settings"
              />{/snippet}
            {#if capabilities?.independentBotGroups}<MenuItem onselect={() => (edit = true)}>Edit group</MenuItem>
              <MenuItem onselect={() => (policy = true)}>Change finish check</MenuItem>{/if}
            <MenuItem onselect={() => request({ action: "reset" })}>Reset group</MenuItem>
            <MenuItem onselect={() => request({ action: "archive" })}>Archive group</MenuItem>
          </DropdownMenu>
        {/if}
      {/snippet}
    </RoomHeader>
    <GatewayConnectionBanner />
    {#if history.error}<Alert tone="error"
        >{history.error}{#snippet actions()}<Button
            size="sm"
            disabled={history.loading}
            onclick={() => history.refresh()}>Retry</Button
          >{/snippet}</Alert
      >{/if}
    {#if error && !confirm}<Alert tone="error">{error}</Alert>{/if}
  </div>
  <RoomTimeline bind:this={timeline} {headerHeight} {history} {questions} {busy} onreply={message} oncontrol={request}>
    {#snippet footer()}
      {#if room && !room.archived}
        <RoomComposer
          bind:this={composer}
          {room}
          bind:quote
          answerAvailable={!!quote && questions.some((q) => q.id === quote?.id)}
          onsent={sent}
        />
      {/if}
    {/snippet}
  </RoomTimeline>
  {#if room && !room.archived}
    <RoomEditor {room} bind:open={edit} onsaved={(view) => history.apply(view)} />
    <Dialog bind:open={policy} title="Group finish check"><FinishPolicy kind="room" id={room.id} /></Dialog>
    <Dialog bind:open={confirm} title={destructiveLabel} dismissible={!busy}>
      <div class="grid gap-4">
        <p class="text-sm">
          {destructive?.action === "archive"
            ? "Current work stops. You can still read this group after archiving it."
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
