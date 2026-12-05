<script lang="ts">
  import { untrack } from "svelte";
  import type { ui } from "@canopy/contracts";
  import { plural } from "@canopy/domain/humanize";
  import { splitId } from "@canopy/domain/computers";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import { memberLabel } from "./members.ts";
  import MemberPicker from "./MemberPicker.svelte";
  import RoomMaterials from "./RoomMaterials.svelte";
  import { postMessage, retryKey, type MaterialSelection } from "./api.ts";

  let {
    room,
    project,
    quote,
    open = $bindable(false),
    onsent,
  }: {
    room: ui.BotRoom;
    project?: ui.Project | undefined;
    quote?: ui.BotRoomEntry | undefined;
    open?: boolean;
    onsent: (view: ui.BotRoomView) => void;
  } = $props();

  const modes = [
    { value: "note", label: "Note", description: "Post to the room without asking for a reply." },
    { value: "opinions", label: "Independent opinions", description: "Each selected bot answers the same question." },
    {
      value: "synthesis",
      label: "Opinions and synthesis",
      description: "A lead summarizes the selected bots’ replies.",
    },
    { value: "consultation", label: "Shared task", description: "One lead can consult up to two other bots." },
  ];

  let approvedRoom = $state.raw<ui.BotRoom>();
  let mode = $state("note");
  let text = $state("");
  let selected = $state<string[]>([]);
  let lead = $state("");
  let minutes = $state(15);
  let workspace = $state("");
  let materialPicker = $state<ReturnType<typeof RoomMaterials>>();
  let materials = $state<MaterialSelection[]>([]);
  let error = $state("");
  let busy = $state(false);
  let key = retryKey();

  $effect(() => {
    if (open)
      untrack(() => {
        approvedRoom = room;

        const author =
          quote?.epoch === room.epoch && room.members.find((member) => member.botId === quote?.authorBotId);

        mode = author && !answer ? "opinions" : "note";
        selected = author ? [author.botId] : [];
        lead = room.leadBotId;
        minutes = 15;
        workspace = error = "";
        text = quote && quote.epoch !== room.epoch ? quote.text : "";
        materials = [];
        key = retryKey();
      });
  });

  const answer = $derived(quote?.kind === "question_to_owner" && quote.epoch === room.epoch);
  const leadNeeded = $derived(mode === "synthesis" || mode === "consultation");
  const pool = $derived(room.members.filter((member) => mode !== "consultation" || member.botId !== lead));
  const recipients = $derived(mode === "note" ? [] : selected.filter((id) => pool.some((m) => m.botId === id)));

  const turns = $derived(
    mode === "consultation"
      ? recipients.length
        ? 2 + Math.min(2, recipients.length)
        : 1
      : recipients.length + (mode === "synthesis" ? 1 : 0),
  );

  const workspaces = $derived(project?.workspaces.filter((item) => !splitId(item.id).node) ?? []);

  const valid = $derived(
    !materialPicker?.incomplete() &&
      (text.trim() || (mode === "note" && materials.length > 0 && !answer)) &&
      (mode === "note" || (Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440)) &&
      (!leadNeeded || lead) &&
      (!(mode === "opinions" || mode === "synthesis") || recipients.length > 0) &&
      recipients.length <= 4,
  );

  async function send(event: SubmitEvent) {
    event.preventDefault();

    if (busy || !valid || !approvedRoom || approvedRoom.epoch !== room.epoch) return;
    busy = true;
    error = "";

    try {
      const result = await postMessage(
        approvedRoom,
        {
          mode,
          text: text.trim(),
          recipientBotIds: recipients,
          leadBotId: leadNeeded ? lead : undefined,
          quoteEntryId: quote && quote.epoch === room.epoch ? quote.id : undefined,
          collectionMinutes: mode !== "note" ? Number(minutes) : undefined,
          workspaceId: mode !== "note" ? workspace || undefined : undefined,
          materials,
        },
        key,
      );

      open = false;
      onsent(result);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Could not send this message. Try again.";
    } finally {
      busy = false;
    }
  }
</script>

<Dialog
  bind:open
  title={answer
    ? "Answer question"
    : quote && quote.epoch !== room.epoch
      ? "Share an excerpt"
      : quote
        ? "Reply in room"
        : "Post to room"}
  dismissible={!busy}
  size="lg"
>
  <form class="grid min-w-0 gap-4" onsubmit={send}>
    {#if quote && quote.epoch !== room.epoch}<p class="text-sm wrap-anywhere text-muted">
        Edit the excerpt before sharing it with {room.members
          .map((member) => memberLabel(member, room.members))
          .join(", ") || "the current group"}.
      </p>
    {:else if quote}<blockquote class="line-clamp-3 border-l-2 border-divider pl-3 text-sm wrap-anywhere text-muted">
        {quote.text}
      </blockquote>{/if}
    <Field label="Message"
      ><Textarea
        data-autofocus
        rows={3}
        maxlength={32000}
        bind:value={text}
        required={mode !== "note" || !materials.length || answer}
      /></Field
    >
    {#if !answer}<Field label="Response format"
        ><Select
          value={mode}
          options={modes}
          onchange={(next) => {
            mode = next;
            selected = [];
          }}
        /></Field
      >
    {/if}
    {#if leadNeeded}
      <Field label="Lead"
        ><Select
          bind:value={lead}
          placeholder="Choose a lead"
          options={room.members.map((member) => ({ value: member.botId, label: memberLabel(member, room.members) }))}
        /></Field
      >
    {/if}
    {#if mode !== "note"}
      {#if pool.length || mode !== "consultation"}
        <MemberPicker
          label={mode === "consultation" ? "Allow consultations with" : "Ask for an opinion"}
          members={pool}
          bind:selected
          limit={4}
        />
      {/if}
      <Disclosure summaryClass="py-1 text-sm font-medium">
        {#snippet summary()}Deadline and workspace{/snippet}
        <div class="grid gap-3 pt-2">
          <Field label="Collection time (minutes)"
            ><Input type="number" bind:value={minutes} min={1} max={1440} required /></Field
          >
          {#if workspaces.length}
            <Field
              label="Allow work in a project thread"
              description="A bot can start a read-only thread in this workspace. Everyone in the room gets its status report."
            >
              <Select
                bind:value={workspace}
                options={[
                  { value: "", label: "No workspace access" },
                  ...workspaces.map((w) => ({
                    value: w.id,
                    label: w.label || w.rootPath,
                    description: w.label && w.label !== w.rootPath ? w.rootPath : undefined,
                  })),
                ]}
              />
            </Field>
          {/if}
        </div>
      </Disclosure>
    {/if}
    {#if approvedRoom && !answer}<RoomMaterials
        room={approvedRoom}
        bind:this={materialPicker}
        bind:selections={materials}
      />{/if}
    <p class="text-sm text-muted" role="status">
      {answer
        ? "Your answer goes to the waiting consultant and everyone in the room."
        : mode === "note"
          ? "No bot will reply."
          : `Up to ${plural(turns, "work turn")}.`}
    </p>
    {#if error}<Alert tone="error">{error}</Alert>{/if}
    <DialogActions
      ><Button disabled={busy} onclick={() => (open = false)}>Cancel</Button><Button
        type="submit"
        variant="primary"
        loading={busy}
        disabled={!valid}>{answer ? "Send answer" : mode === "note" ? "Post note" : "Send request"}</Button
      ></DialogActions
    >
  </form>
</Dialog>
