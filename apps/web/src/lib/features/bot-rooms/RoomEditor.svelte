<script lang="ts">
  import { untrack } from "svelte";
  import type { ui } from "@canopy/contracts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import { botList } from "#lib/features/bots/bot-list.svelte.ts";
  import { eligibleBots, memberLabel } from "@canopy/client-state/room-members";
  import MemberPicker from "./MemberPicker.svelte";
  import { retryKey, saveRoom } from "./api.ts";

  let {
    open = $bindable(false),
    room,
    onsaved,
    ondismiss,
  }: {
    open?: boolean;
    ondismiss?: () => void;
    room?: ui.BotRoom;
    onsaved: (view: ui.BotRoomView) => void;
  } = $props();

  let key = retryKey();
  let name = $state("");
  let selected = $state<string[]>([]);
  let lead = $state("");
  let epoch = $state(0);
  let original = $state<string[]>([]);
  let busy = $state(false);
  let error = $state("");

  $effect(() => (open ? botList.use() : undefined));

  $effect(() => {
    if (open)
      untrack(() => {
        key = retryKey();
        name = room?.name ?? "";
        original = room?.members.map((m) => m.botId) ?? [];
        selected = [...original];
        lead = room?.leadBotId ?? "";
        epoch = room?.epoch ?? 0;
        error = "";
      });
  });

  function dismiss() {
    open = false;
    ondismiss?.();
  }

  const members = $derived.by(() => {
    const choices = eligibleBots(botList.list);

    for (const member of room?.members ?? [])
      if (!choices.some((item) => item.botId === member.botId)) choices.push(member);

    return choices;
  });

  const leadOptions = $derived([
    { value: "", label: "Choose when sending" },
    ...members
      .filter((m) => selected.includes(m.botId))
      .map((m) => ({ value: m.botId, label: memberLabel(m, members) })),
  ]);

  const changedMembers = $derived(original.length !== selected.length || selected.some((id) => !original.includes(id)));

  const availableSelection = $derived(selected.filter((id) => members.some((member) => member.botId === id)));
  const canSave = $derived(!!name.trim() && availableSelection.length > 0);

  async function save(event: SubmitEvent) {
    event.preventDefault();

    if (busy || !canSave) return;
    busy = true;
    error = "";

    try {
      const view = await saveRoom(
        room?.id,
        epoch,
        name.trim(),
        availableSelection,
        availableSelection.includes(lead) ? lead : "",
        key,
      );

      open = false;
      onsaved(view);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Could not save this group. Try again.";
    } finally {
      busy = false;
    }
  }
</script>

<Dialog
  bind:open={
    () => open,
    (next) => {
      if (!next) dismiss();
    }
  }
  title={room ? "Edit group" : "Create group"}
  dismissible={!busy}
>
  <form class="grid gap-4" onsubmit={save}>
    <Field label="Group name"><Input bind:value={name} maxlength={128} required disabled={busy} data-autofocus /></Field
    >
    {#if members.length}
      <MemberPicker label="Members" limit={32} {members} bind:selected disabled={busy} />
      <Field label="Default lead">
        <Select
          value={availableSelection.includes(lead) ? lead : ""}
          options={leadOptions}
          onchange={(id) => (lead = id)}
          disabled={busy || !availableSelection.length}
        />
      </Field>
    {:else if botList.loaded && !botList.error}
      <p class="text-sm text-muted">
        Add a bot to start a group. <a class="underline" href="/bots?create=1">Create bot</a>
      </p>
    {:else if !botList.error}
      <p class="text-sm text-muted" role="status">Loading bots…</p>
    {/if}
    {#if room && changedMembers}<Alert tone="warning"
        >Changing members stops current work. Bots start with an empty history.</Alert
      >{/if}
    {#if error || botList.error}<Alert tone="error">{error || botList.error}</Alert>{/if}
    <DialogActions
      ><Button onclick={dismiss} disabled={busy}>Cancel</Button>
      <Button type="submit" variant="primary" loading={busy} disabled={!canSave}
        >{room ? "Save changes" : "Create group"}</Button
      >
    </DialogActions>
  </form>
</Dialog>
