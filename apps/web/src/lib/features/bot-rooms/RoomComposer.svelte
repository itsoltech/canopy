<script lang="ts">
  import { onDestroy, tick, untrack } from "svelte";
  import type { ui } from "@canopy/contracts";
  import { plural } from "@canopy/domain/humanize";
  import RoundButton from "#lib/features/bots/components/RoundButton.svelte";
  import { registerUnsentWork } from "#lib/features/workers/unsent-work.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { memberLabel } from "./members.ts";
  import { postMessage } from "./api.ts";
  import RoomComposerQuote from "./RoomComposerQuote.svelte";
  import RoomComposerOptions from "./RoomComposerOptions.svelte";
  import RoomMaterials from "./RoomMaterials.svelte";
  import { RoomComposerDraft } from "./room-composer-draft.svelte.ts";

  let {
    room,
    project,
    quote = $bindable(),
    answerAvailable = false,
    onsent,
  }: {
    room: ui.BotRoom;
    project?: ui.Project | undefined;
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

  const id = $props.id();
  let draft = $state(untrack(() => new RoomComposerDraft(room)));
  let scope = untrack(() => room);
  let previousQuote: string | undefined;
  let editor = $state<HTMLTextAreaElement>();
  let picker = $state<ReturnType<typeof RoomMaterials>>();
  let panel = $state<"options" | "materials">();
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
  const recipients = $derived(draft.recipients());
  const audience = $derived(room.members.map((m) => memberLabel(m, room.members)).join(", "));

  function name(botId: string) {
    const member = room.members.find((m) => m.botId === botId);

    return member ? memberLabel(member, room.members) : botId;
  }

  const route = $derived(answer ? `Answer to ${name(quote?.authorBotId ?? "")}` : draft.route(room));
  const routingIssue = $derived(answer ? "" : draft.routingIssue());

  const valid = $derived(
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
        const retained = current.id === scope.id ? draft.text : "";
        review = !!(retained || quote || failed || pending || picker?.incomplete() || draft.materials.length);
        scope = current;
        draft = new RoomComposerDraft(current);
        draft.text = retained;
        pending = failed = undefined;
        quote = undefined;
        previousQuote = panel = undefined;
        error = "";

        return;
      }

      if (origin?.id === previousQuote) return;
      previousQuote = origin?.id;
      draft.excerpt = origin && origin.epoch !== current.epoch ? origin.text : "";

      if (origin) {
        panel = undefined;

        if (origin.epoch === current.epoch && current.members.some((m) => m.botId === origin.authorBotId)) {
          draft.mode = "opinions";
          draft.selected = [origin.authorBotId];
        }
      }
    });
  });

  export function focus() {
    editor?.focus({ preventScroll: true });
  }

  async function showPanel(next: "options" | "materials" | undefined) {
    panel = next;

    if (!next) return focus();

    if (next === "materials") materialOpen = true;
    await tick();

    if (panel === next)
      document
        .getElementById(`${id}-${next}`)
        ?.querySelector<HTMLElement>('[role="combobox"], summary')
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

    if (!quote && post.draft.mode === "opinions") draft.selected = post.draft.recipients();
    quote = panel = undefined;
    materialOpen = false;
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

  function keyboard(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();

    if (!event.repeat) send();
  }
</script>

<div class="grid min-w-0 gap-1">
  {#if review}
    <Alert tone="warning"
      >Room membership or history changed. Review who can read your message: {audience || "No members"}.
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
      hidden={panel !== "options"}
      class="max-h-[min(38dvh,22rem)] overflow-y-auto overscroll-contain rounded-xl border border-divider bg-surface p-3"
    >
      <div class="grid gap-3">
        <RoomComposerOptions {room} {project} {draft} />
        <div>
          <Button size="sm" onclick={() => showPanel(undefined)}>Done</Button>
        </div>
      </div>
    </div>
    <div
      id="{id}-materials"
      hidden={panel !== "materials"}
      class="max-h-[min(38dvh,22rem)] overflow-y-auto overscroll-contain rounded-xl border border-divider bg-surface p-3"
    >
      {#key draft}{@const owner = draft}<RoomMaterials
          {room}
          bind:this={picker}
          bind:selections={owner.materials}
          bind:previews={owner.previews}
          bind:open={materialOpen}
        />{/key}
      <Button size="sm" class="mt-2" onclick={() => showPanel(undefined)}>Done</Button>
    </div>
  {/if}
  <div class="flex min-w-0 items-center gap-2 px-2">
    {#if answer}<span id="{id}-route" class="truncate text-sm text-muted">{route} · Visible to the room</span>
    {:else}
      <button
        id="{id}-route"
        type="button"
        class="flex min-w-0 items-center gap-1 rounded-md px-1 py-1 text-sm font-medium text-muted focus-ring hover:text-ink"
        aria-expanded={panel === "options"}
        aria-controls="{id}-options"
        title={route}
        onclick={() => showPanel(panel === "options" ? undefined : "options")}
      >
        <span class="line-clamp-2 text-start wrap-anywhere">{route}</span><Icon
          name="chevron-down"
          class={[
            "shrink-0 transition-transform duration-(--duration-fast) motion-reduce:transition-none",
            panel === "options" && "rotate-180",
          ]}
        />
      </button>
      {#if draft.materials.length || picker?.incomplete()}<button
          type="button"
          class="shrink-0 rounded px-1 text-xs text-muted underline focus-ring"
          onclick={() => showPanel("materials")}
          >{picker?.incomplete() ? "Finish material selection" : plural(draft.materials.length, "material")}</button
        >{/if}
    {/if}
  </div>
  <div
    role="group"
    aria-label="Room message composer"
    class="flex min-w-0 items-end gap-1 rounded-[1.75rem] bg-white p-1.5 shadow-sm ring-1 ring-zinc-950/10 has-focus-visible:ring-zinc-950/20 dark:bg-zinc-900 dark:shadow-none dark:ring-white/10 dark:has-focus-visible:ring-white/20"
  >
    {#if !answer}<RoundButton
        icon="plus"
        label="Share material"
        variant="secondary"
        onclick={() => showPanel(panel === "materials" ? undefined : "materials")}
      />{/if}
    <textarea
      bind:this={editor}
      bind:value={draft.text}
      aria-label={answer ? "Answer question" : "Message"}
      aria-describedby="{id}-route"
      placeholder={answer ? "Answer the question…" : draft.mode === "note" ? "Write a note…" : "Message the room…"}
      rows={1}
      maxlength={32000}
      onkeydown={keyboard}
      class="field-sizing-content max-h-[min(28dvh,12rem)] min-h-9 min-w-0 flex-1 resize-none self-center overflow-y-auto overscroll-contain bg-transparent px-2 py-1.5 text-base/6 outline-none placeholder:text-muted sm:min-h-8 sm:py-1 sm:text-sm/6"
    ></textarea>
    <RoundButton
      icon="arrow-up"
      label={sendLabel}
      tooltip={routingIssue || sendLabel}
      variant="primary"
      unavailable={!valid || !!failed}
      busy={!!pending}
      onclick={send}
    />
  </div>
</div>
