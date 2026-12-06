<script lang="ts">
  import { onDestroy, tick, untrack } from "svelte";
  import type { ui } from "@canopy/contracts";
  import { plural } from "@canopy/domain/humanize";
  import BotAvatar from "#lib/features/bots/components/BotAvatar.svelte";
  import RoundButton from "#lib/features/bots/components/RoundButton.svelte";
  import { registerUnsentWork } from "#lib/features/workers/unsent-work.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import MentionEditor from "#lib/features/mentions/MentionEditor.svelte";
  import { BOT_MENTION_TRIGGERS } from "#lib/features/bots/mention-sources.svelte.ts";
  import { copiedValue } from "#lib/features/mentions/chip-edits.ts";
  import { toHtml, type EditorControls } from "#lib/features/mentions/editor.ts";
  import { RoomMentionSources } from "./room-mentions.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { roomWorkspaceOptions } from "@canopy/client-state/room-composer";
  import { memberLabel } from "@canopy/client-state/room-members";
  import { postMessage } from "./api.ts";
  import RoomComposerQuote from "./RoomComposerQuote.svelte";
  import RoomComposerOptions from "./RoomComposerOptions.svelte";
  import RoomMaterials from "./RoomMaterials.svelte";
  import { RoomComposerDraft } from "./room-composer-draft.svelte.ts";

  let {
    room,
    quote = $bindable(),
    answerAvailable = false,
    onsent,
  }: {
    room: ui.BotRoom;
    quote?: ui.BotRoomEntry | undefined;
    answerAvailable?: boolean;
    onsent: (view: ui.BotRoomView) => void;
  } = $props();

  type Post = {
    room: ui.BotRoom;
    draft: RoomComposerDraft;
    quote: ui.BotRoomEntry | undefined;
    body: Parameters<typeof postMessage>[1];
  };

  const overview = useOverview();
  const settings = useSettings();
  const workspaces = $derived(settings.moduleEnabled("threads") ? roomWorkspaceOptions(room, overview.projects) : []);
  const id = $props.id();
  let draft = $state(untrack(() => new RoomComposerDraft(room)));
  let scope = untrack(() => room);
  let previousQuote: string | undefined;
  let editor = $state<EditorControls>();
  let anchor = $state<HTMLDivElement>();
  const sources = new RoomMentionSources(() => room.members);
  let picker = $state<ReturnType<typeof RoomMaterials>>();
  let optionsOpen = $state(false);
  let materialOpen = $state(false);
  let review = $state(false);
  let pending = $state.raw<Post>();
  let failed = $state.raw<Post>();
  let error = $state("");
  let mounted = true;

  onDestroy(() => {
    mounted = false;
  });

  const answer = $derived(quote?.kind === "question_to_owner" && quote.epoch === room.epoch);
  const excerpt = $derived(!!quote && quote.epoch !== room.epoch);
  const message = $derived([excerpt && draft.excerpt.trim(), draft.text.trim()].filter(Boolean).join("\n\n"));
  const recipients = $derived(draft.recipients(room));
  const audience = $derived(room.members.map((m) => memberLabel(m, room.members)).join(", "));

  function name(botId: string) {
    const member = room.members.find((m) => m.botId === botId);

    return member ? memberLabel(member, room.members) : botId;
  }

  const route = $derived(answer ? `Answer to ${name(quote?.authorBotId ?? "")}` : draft.route(room));
  const missingWorkspace = $derived(!!draft.workspace && !workspaces.some((w) => w.value === draft.workspace));
  const routingIssue = $derived(answer ? "" : draft.routingIssue(room, missingWorkspace));

  const choosing = $derived(!answer && draft.mode === "opinions" && sources.choosing);

  const valid = $derived(
    !choosing &&
      !review &&
      !room.archived &&
      message.length <= 32000 &&
      (answer
        ? answerAvailable && !!message
        : !picker?.incomplete() && !routingIssue && (!!message || (draft.mode === "note" && !!draft.materials.length))),
  );

  const sendLabel = $derived(answer ? "Send answer" : draft.mode === "note" ? "Post note" : "Send message");

  $effect(() =>
    registerUnsentWork(
      () => !!(draft.text || quote || draft.materials.length || picker?.incomplete() || pending || failed),
    ),
  );

  $effect(() => {
    const current = room;
    const origin = quote;
    untrack(() => {
      if (current.id !== scope.id || current.epoch !== scope.epoch) {
        const previous = current.id === scope.id ? draft : undefined;
        const retained = previous?.text ?? "";
        review = !!(retained || quote || failed || pending || picker?.incomplete() || draft.materials.length);
        scope = current;
        draft = new RoomComposerDraft(current);
        draft.text = retained;
        draft.mentions = previous?.mentions ?? [];
        pending = failed = undefined;
        quote = undefined;
        previousQuote = undefined;
        optionsOpen = materialOpen = false;
        error = "";

        return;
      }

      if (origin?.id === previousQuote) return;
      previousQuote = origin?.id;
      draft.excerpt = origin && origin.epoch !== current.epoch ? origin.text : "";

      if (origin) optionsOpen = false;
    });
  });

  export function focus() {
    editor?.focus();
  }

  async function showOptions(open: boolean) {
    optionsOpen = open;

    if (!open) return focus();

    await tick();

    if (optionsOpen)
      document
        .getElementById(`${id}-options`)
        ?.querySelector<HTMLElement>('[role="combobox"]')
        ?.focus({ preventScroll: true });
  }

  function dismissQuote() {
    quote = undefined;
    focus();
  }

  function send() {
    if (!valid || failed || pending || scope.id !== room.id || scope.epoch !== room.epoch) return;

    const post: Post = {
      room,
      draft,
      quote,
      body: {
        mode: answer ? "note" : draft.mode,
        text: message,
        recipientBotIds: answer ? [] : [...recipients],
        leadBotId: !answer && draft.leadNeeded ? draft.lead : undefined,
        quoteEntryId: quote && !excerpt ? quote.id : undefined,
        collectionMinutes: !answer && draft.mode !== "note" ? draft.minutes : undefined,
        workspaceId: !answer && draft.mode !== "note" ? draft.workspace || undefined : undefined,
        materials: answer ? [] : $state.snapshot(draft.materials),
      },
    };

    draft = new RoomComposerDraft(room);

    quote = undefined;
    optionsOpen = materialOpen = false;
    focus();
    void deliver(post);
  }

  async function deliver(post: Post) {
    if (pending || post.room.id !== room.id || post.room.epoch !== room.epoch) return;
    pending = post;
    error = "";

    try {
      const view = await postMessage(post.room, post.body, post.draft.key);

      if (mounted && post.room.id === room.id && post.room.epoch === room.epoch) {
        failed = undefined;
        onsent(view);
      }
    } catch (cause) {
      if (mounted && post.room.id === room.id && post.room.epoch === room.epoch) {
        failed = post;
        error = cause instanceof Error ? cause.message : "Could not send this message.";
      }
    } finally {
      if (pending === post) pending = undefined;
    }
  }

  function editFailed(post: Post) {
    failed = undefined;
    error = "";
    draft = post.draft;
    previousQuote = post.quote?.id;
    quote = post.quote;
    focus();
  }

  function paste(event: ClipboardEvent) {
    if (event.target !== editor?.root) return;
    const copied = copiedValue(event.clipboardData);

    if (!copied?.quotes?.length) return;

    // Room messages only link to entries in their room. Keep the visible clipboard text and room mentions.
    event.preventDefault();
    const mentions = !answer && draft.mode === "opinions" ? copied.mentions.filter(sources.accepts) : [];
    document.execCommand(
      "insertHTML",
      false,
      toHtml({ text: copied.text, mentions }, undefined, sources.renderMention),
    );
  }

  function keyboard(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();

    if (!event.repeat) send();
  }
</script>

<div class="grid min-w-0 gap-1">
  {#if review}
    <Alert tone="warning"
      >Group membership or history changed. Review who can read your message: {audience || "No members"}.
      {#snippet actions()}<Button
          size="sm"
          onclick={() => {
            review = false;
            focus();
          }}>Continue</Button
        >{/snippet}
    </Alert>
  {/if}
  {#if failed}
    {@const post = failed}
    <Alert tone="error"
      ><p>{error || "Retrying message…"}</p>
      <p class="line-clamp-2 wrap-anywhere">{post.body.text}</p>
      <div class="mt-2 flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={!!pending}
          onclick={() => {
            focus();
            void deliver(post);
          }}>Retry</Button
        >
        {#if !draft.text && !quote && !draft.materials.length && !picker?.incomplete()}<Button
            size="sm"
            disabled={!!pending}
            onclick={() => editFailed(post)}>Edit</Button
          >{/if}
        <Button
          size="sm"
          disabled={!!pending}
          onclick={() => {
            failed = undefined;
            error = "";
            focus();
          }}>Discard</Button
        >
      </div>
    </Alert>
  {/if}
  {#if quote}
    <RoomComposerQuote
      {quote}
      {excerpt}
      {answer}
      {answerAvailable}
      {audience}
      author={quote.kind === "workspace_report"
        ? "Canopy"
        : quote.authorBotId
          ? name(quote.authorBotId)
          : "your message"}
      bind:value={draft.excerpt}
      onremove={dismissQuote}
    />
  {/if}
  {#if !answer}
    <div
      id="{id}-options"
      hidden={!optionsOpen}
      class="max-h-[min(38dvh,22rem)] overflow-y-auto overscroll-contain rounded-xl border border-divider bg-surface p-3"
    >
      <div class="grid gap-3">
        <RoomComposerOptions {room} {draft} {workspaces} {missingWorkspace} />
        {#key draft}{@const owner = draft}<RoomMaterials
            {room}
            bind:this={picker}
            bind:selections={owner.materials}
            bind:previews={owner.previews}
            bind:open={materialOpen}
          />{/key}
        <div><Button size="sm" onclick={() => showOptions(false)}>Done</Button></div>
      </div>
    </div>
  {/if}
  {#if answer || draft.mode !== "opinions"}
    <span class="px-2 text-sm text-muted">{route}{answer ? " · Visible to the group" : ""}</span>
  {/if}
  {#if message.length > 32000}
    <p role="status" class="px-2 text-sm text-muted">
      Shorten the message by {plural(message.length - 32000, "character")}.
    </p>
  {/if}
  {#if (draft.mode === "opinions" || missingWorkspace) && routingIssue}
    <p role="status" class="px-2 text-sm text-muted">{routingIssue}</p>
  {/if}
  {#if !answer && (draft.materials.length || picker?.incomplete())}
    <button
      type="button"
      class="w-fit rounded px-2 text-sm text-muted underline focus-ring"
      onclick={() => {
        materialOpen = true;
        void showOptions(true);
      }}>{picker?.incomplete() ? "Finish material selection" : plural(draft.materials.length, "material")}</button
    >
  {/if}
  <div
    bind:this={anchor}
    onkeydowncapture={(event) => {
      if (event.target === editor?.root && event.key === "Enter" && event.keyCode === 229) event.stopPropagation();
    }}
    role="group"
    aria-label="Group message composer"
    class="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-end gap-x-1 rounded-[1.75rem] bg-white p-1.5 shadow-sm ring-1 ring-zinc-950/10 has-focus-visible:ring-zinc-950/20 dark:bg-zinc-900 dark:shadow-none dark:ring-white/10 dark:has-focus-visible:ring-white/20"
  >
    {#if !answer}<div class="col-start-1 row-start-2">
        <RoundButton
          icon="plus"
          label="Message options"
          variant="secondary"
          onclick={() => showOptions(!optionsOpen)}
        />
      </div>{/if}
    <MentionEditor
      id="{id}-message"
      label={answer ? "Answer question" : "Message"}
      bind:value={draft.text}
      bind:mentions={draft.mentions}
      bind:editor
      sources={!answer && draft.mode === "opinions" ? sources : undefined}
      triggers={BOT_MENTION_TRIGGERS}
      acceptChip={(m) => !answer && draft.mode === "opinions" && sources.accepts(m)}
      {anchor}
      placeholder={answer
        ? "Answer the question…"
        : draft.mode === "note"
          ? "Write a note…"
          : draft.mode === "opinions"
            ? "Message all or @bot…"
            : "Message the group…"}
      onpaste={paste}
      onkeydown={keyboard}
      containerClass={[answer ? "col-span-2 col-start-1" : "col-start-2", "row-start-2 self-center"]}
      suggestionsClass="col-span-3 row-start-1 min-w-0 overflow-hidden rounded-t-2xl"
      class="max-h-[min(28dvh,12rem)] min-h-9 overflow-y-auto overscroll-contain px-2 py-1.5 text-base/6 sm:min-h-8 sm:py-1 sm:text-sm/6"
    >
      {#snippet optionIcon(option)}
        <BotAvatar participant={sources.participant(option.data.name, option.title)} size="xs" />
      {/snippet}
    </MentionEditor>
    <div
      class="col-start-3 row-start-2"
      onpointerdowncapture={(event) => {
        // Keep the editor focused: a blur would dismiss the picker before the send click.
        if (choosing) event.preventDefault();
      }}
    >
      <RoundButton
        icon="arrow-up"
        label={sendLabel}
        tooltip={choosing ? "Choose a bot or dismiss the suggestions." : routingIssue || sendLabel}
        variant="primary"
        unavailable={!valid || !!failed}
        busy={!!pending}
        onclick={send}
      />
    </div>
  </div>
</div>
