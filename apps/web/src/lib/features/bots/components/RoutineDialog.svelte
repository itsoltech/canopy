<script lang="ts">
  import type { bots, ui } from "@canopy/contracts";
  import type { ChatMessageView } from "@canopy/domain/bot-chat";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import { toast } from "#lib/shared/ui/toast.svelte.ts";
  import {
    defaultRoutineTask,
    defaultRoutineNotification,
    hasRoutineSource,
    type RoutineTiming,
    routineRequest,
    routineRequestId,
    routineSource,
  } from "../routine-request.ts";
  import RoutineSchedule from "./RoutineSchedule.svelte";

  let {
    bot,
    snapshot,
    disabled,
    onsend,
    class: className,
  }: {
    bot: bots.Bot;
    snapshot: bots.BotConversation;
    disabled: boolean;
    onsend: (id: string, text: string, source?: ui.Quote) => Promise<boolean>;
    class?: ClassValue;
  } = $props();

  let open = $state(false);
  let source = $state.raw<ui.Quote>();
  let task = $state(defaultRoutineTask);
  let notification = $state(defaultRoutineNotification);
  let schedule = $state<RoutineTiming>();
  let busy = $state(false);
  let failed = $state(false);
  let confirmed = $state("");
  const text = $derived(schedule ? routineRequest({ task, notification, withoutExample: !source, ...schedule }) : "");

  const available = $derived(!source || hasRoutineSource(snapshot.messages, bot.id, source));

  const previous = $derived(
    text &&
      snapshot.messages.findLast(
        (m) =>
          m.senderId === "user" &&
          m.text === text &&
          (source ? m.quotes.some((q) => q.sourceItemId === source?.sourceItemId) : !m.quotes.length),
      )?.id,
  );

  const ready = $derived(
    !disabled &&
      available &&
      !busy &&
      open &&
      task.trim() &&
      notification.trim() &&
      schedule &&
      (!previous || confirmed === previous),
  );

  export function show(message?: ChatMessageView) {
    if (busy || open) return;
    source = message ? routineSource(bot.id, message) : undefined;
    task = message ? defaultRoutineTask : "";
    notification = message ? defaultRoutineNotification : "Send me the result after every run.";
    confirmed = "";
    failed = false;
    schedule = undefined;
    open = true;
  }

  async function send() {
    if (!ready || !schedule || schedule.next <= Date.now()) return;
    busy = true;
    failed = false;

    try {
      const request = text;
      const quote = source;
      const id = await routineRequestId(quote ?? { sourceThreadId: bot.id, sourceItemId: "" }, request, previous || "");

      if (!(await onsend(id, request, quote))) {
        failed = true;

        return;
      }

      open = false;
      toast("Routine request sent");
    } catch {
      failed = true;
    } finally {
      busy = false;
    }
  }
</script>

<Dialog
  bind:open
  title="Send a routine request"
  description="This request lets the bot schedule the task. One-time approvals don’t carry over."
  dismissible={!busy}
  onexited={() => {
    source = undefined;
    schedule = undefined;
  }}
  stickyHeader
  class={className}
>
  <div class="grid min-w-0 gap-4 text-base/6 sm:text-sm/5">
    {#if source}
      <div class="grid gap-1 border-s-2 border-divider ps-3">
        <p class="font-medium">Example from {bot.configuration?.name || "this bot"}</p>
        <blockquote class="max-h-[4lh] overflow-y-auto whitespace-pre-wrap text-muted select-text">
          {source.text}
        </blockquote>
      </div>
    {/if}
    <Field label="Task">
      <Textarea
        data-autofocus
        name="task"
        placeholder="What should the bot do?"
        bind:value={task}
        rows={2}
        maxlength={16000}
        disabled={busy}
        required
      />
    </Field>
    {#key source}<RoutineSchedule bind:schedule disabled={busy} />{/key}
    <Field label="When to notify me">
      <Textarea name="notification" bind:value={notification} rows={2} maxlength={4000} disabled={busy} required />
    </Field>
    {#if text}
      <Disclosure summaryClass="py-1">
        {#snippet summary()}Preview request{/snippet}
        <p class="pt-2 whitespace-pre-wrap text-muted select-text">{text}</p>
      </Disclosure>
    {/if}
  </div>
  {#snippet footer()}
    {#if previous && !busy}
      <Checkbox
        class="pb-3"
        name="again"
        label="Send this request again"
        description="You already sent this request. Repeating it can create a second routine."
        bind:checked={() => confirmed === previous, (value) => (confirmed = value ? previous || "" : "")}
      />
    {/if}
    {#if open && !busy && (!available || disabled || failed)}
      <p role="alert" class="pb-3 text-base/6 sm:text-sm/5">
        {#if !available}This reply is unavailable. Choose another reply.
        {:else if disabled}Wait until you can send messages in this chat.
        {:else}Couldn’t confirm delivery. Check the chat before you try again.{/if}
      </p>
    {/if}
    <DialogActions>
      <Button disabled={busy} onclick={() => (open = false)}>Cancel</Button>
      <Button variant="primary" loading={busy} disabled={!ready} onclick={send}>Send request</Button>
    </DialogActions>
  {/snippet}
</Dialog>
