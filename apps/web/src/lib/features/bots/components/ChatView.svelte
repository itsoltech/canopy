<script lang="ts">
  import type { VoiceMode } from "#lib/features/voice/realtime-voice.ts";
  import { tick, untrack, type Snippet } from "svelte";
  import type { Mention, ui } from "@canopy/contracts";
  import CiteLayer from "#lib/features/quotes/CiteLayer.svelte";
  import { useConversationStop } from "#lib/features/desktop/conversation-stop.svelte.ts";
  import { useQuoteDrafts } from "#lib/features/quotes/quote-drafts.svelte.ts";
  import { toast } from "#lib/shared/ui/toast.svelte.ts";
  import type { ClassValue } from "svelte/elements";
  import type { ExchangeSegment } from "../chat-timeline.ts";
  import type { ChatEntry, ChatMessageView, ConversationView, ParticipantView } from "@canopy/domain/bot-chat";
  import type { ChatHistory } from "../chat-history.ts";
  import type { MascotState } from "../behaviour.ts";
  import type { ApprovalAnswer, ApprovalPolicy } from "./ApprovalCard.svelte";
  import BotComposer from "./BotComposer.svelte";
  import BotStarterPrompts from "./BotStarterPrompts.svelte";
  import ChatTimeline from "./ChatTimeline.svelte";
  import ConversationHeader from "./ConversationHeader.svelte";
  import WatchBar from "./WatchBar.svelte";
  import ConversationSkeleton from "./ConversationSkeleton.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import type { BotComposerDraft } from "../composer-draft.svelte.ts";
  import { FileIntake, provideFileIntake } from "#lib/features/attachments/file-intake.svelte.ts";
  import { provideCitationSource } from "#lib/features/quotes/citation-source.ts";
  import { revealBotCitation } from "../citation-source.ts";

  /**
   * A whole bot chat: header, the scrolling conversation (opens at the "New" divider, else at the end) and
   * the composer, or the bar with "Close chat" in a bot ⇄ bot chat you only read. The conversation follows
   * new messages only while you are at the bottom; scrolled up, a button takes
   * you back down. Reply puts a quote of the message into the composer.
   */
  let {
    conversation,
    loading = false,
    syncing = false,
    history,
    entries,
    me,
    directory = [],
    subtitle,
    firstUnreadId,
    status,
    answering,
    retrying = false,
    policy,
    sending = false,
    running = false,
    stopping = false,
    onstop,
    composerDraft,
    composerDisabledReason,
    voiceMode,
    exchangeHref,
    onsend,
    onanswer,
    onapprove,
    onpolicy,
    onretry,
    onprofile,
    onchangemodel,
    onchangeworker,
    onreact,
    onroutine,
    onclose,
    onattach,
    actions,
    headerNotice,
    preview,
    notice,
    archived,
    class: className,
  }: {
    conversation: ConversationView;
    loading?: boolean;
    syncing?: boolean;
    history?: ChatHistory | undefined;
    entries: readonly ChatEntry[];
    me: ParticipantView;
    directory?: readonly ParticipantView[];
    subtitle?: string | undefined;
    firstUnreadId?: string | undefined;
    status?: Snippet<[ParticipantView]>;
    answering?: Readonly<Record<string, string>>;
    retrying?: boolean;
    policy?: ApprovalPolicy | undefined;
    sending?: boolean;
    running?: boolean;
    stopping?: boolean;
    onstop?: (() => void) | undefined;
    composerDraft?: BotComposerDraft | undefined;
    /** Set when you cannot write right now (e.g. the bot is unavailable); shown in the box. */
    composerDisabledReason?: string | undefined;
    voiceMode?: VoiceMode | undefined;
    exchangeHref?: ((segment: ExchangeSegment) => string) | undefined;
    onsend: (
      text: string,
      mentions: Mention[],
      quotes: ui.Quote[],
      attachments?: ui.Attachment[],
      requestId?: string,
      revision?: bigint,
    ) => void | Promise<boolean | void>;
    onanswer?: ((questionId: string, optionId: string) => void) | undefined;
    onapprove?: ((approvalId: string, answer: ApprovalAnswer) => void) | undefined;
    onpolicy?: ((policy: ApprovalPolicy) => void) | undefined;
    onretry?: (() => void) | undefined;
    onprofile?: ((button: HTMLButtonElement) => void) | undefined;
    onchangemodel?: (() => void) | undefined;
    onchangeworker?: (() => void) | undefined;
    onroutine?: ((message: ChatMessageView) => void) | undefined;
    onreact?: ((messageId: string, emoji: string, active: boolean) => void) | undefined;
    onclose?: (() => void) | undefined;
    onattach?: (() => void) | undefined;
    actions?: Snippet;
    headerNotice?: Snippet;
    preview?: Snippet;
    /** Availability or migration notices scroll below the window's conversation header. */
    notice?: Snippet;
    archived?: Snippet;
    class?: ClassValue;
  } = $props();

  let draft = $state("");
  let draftMentions = $state<Mention[]>([]);
  const quoteDrafts = useQuoteDrafts();
  const quoteKey = $derived(`bot:${conversation.id}`);
  const composerUnavailable = $derived(syncing || Boolean(composerDisabledReason));

  useConversationStop(() =>
    running && onstop && !composerUnavailable && !conversation.archived
      ? { label: "Stop reply", run: onstop, busy: stopping }
      : undefined,
  );

  const submitting = $derived(composerDraft?.sending ?? false);
  let composerRegion = $state<HTMLElement>();
  let composerHeight = $state(0);
  const intake = new FileIntake();

  provideFileIntake(intake);

  const lastSentId = $derived.by(() => {
    const last = entries.findLast(
      (entry) => entry.kind === "message" && entry.message.senderId === me.id && !entry.message.delivery,
    );

    return last?.kind === "message" ? last.message.id : undefined;
  });

  function refreshDraft() {
    if (!document.hidden && !composerUnavailable) void composerDraft?.sync.load();
  }

  $effect(() => {
    const current = composerDraft;
    void lastSentId;

    if (current && !composerUnavailable) untrack(() => void current.sync.load());
  });

  $effect(() => {
    const current = composerDraft;

    if (current) return () => current.sync.flushPending();
  });

  $effect(() => {
    const current = composerDraft;

    if (!current) return;
    void current.text;
    void current.mentions;
    void current.loaded;
    void current.files.files.map((f) => f.status);
    void quoteDrafts.list(current.quoteKey);
    untrack(() => current.persist());
  });

  let timeline = $state<ReturnType<typeof ChatTimeline>>();
  let headerHeight = $state(0);
  let noticeHeight = $state(0);
  let compactHeader = $state(false);
  const compact = $derived(compactHeader && !noticeHeight);
  let chatWidth = $state(0);
  const recipient = $derived(conversation.bots.length === 1 ? conversation.bots[0]?.name : undefined);

  const composerPlaceholder = $derived(
    chatWidth >= 480 && recipient && recipient.length <= 24 ? `Message ${recipient}` : "Message",
  );

  const direct = $derived(conversation.kind === "direct");
  const overlayHeight = $derived(direct ? headerHeight : 0);
  let timelineRegion = $state<HTMLElement>();
  let composer = $state<ReturnType<typeof BotComposer>>();

  /** Scrolls a card or message of this conversation into view. */
  export const reveal = (id: string) => timeline?.reveal(id) ?? Promise.resolve(false);

  export const focusComposer = () => composer?.focus();

  provideCitationSource((quote) => {
    const chat = timeline;

    return revealBotCitation(quote, {
      get entries() {
        return timeline === chat ? entries : [];
      },
      get root() {
        return timeline === chat ? timelineRegion : undefined;
      },
      get history() {
        return timeline === chat ? history : undefined;
      },
      reveal: (id) => chat?.reveal(id) ?? Promise.resolve(false),
    });
  });

  // Living mascots: the header's bot reacts to a new message (`event`) and shows what it is doing.
  let messageEvent = $state(0);
  let previousMessage: string | undefined;
  let previousConversation: string | undefined;

  $effect(() => {
    const id = conversation.id;

    const found = entries.findLast(
      (entry) => entry.kind === "message" || (entry.kind === "event" && entry.event.changes?.length),
    );

    const latest = found?.kind === "message" ? found.message.id : found?.kind === "event" ? found.event.id : undefined;

    if (previousConversation === id && latest && latest !== previousMessage) untrack(() => messageEvent++);
    previousConversation = id;
    previousMessage = latest;
  });

  const mascotState = $derived.by((): MascotState => {
    const last = entries.at(-1);

    if (last?.kind === "error") return "error";

    return last?.kind === "message" && conversation.bots.some((bot) => bot.id === last.message.senderId)
      ? "done"
      : "idle";
  });

  // Your own message goes to the end of the conversation: follow it there.
  function send(text: string, mentions: Mention[], quotes: ui.Quote[]) {
    timeline?.followLatest();
    void onsend(text, mentions, quotes);
  }

  function reply(message: ChatMessageView) {
    // A standalone attachment has no caption to quote. Keep the link to the original message.
    const hasText = Boolean(message.text.trim());

    const text = hasText
      ? message.text
      : [
          ...(message.attachments ?? []).map((file) => file.name),
          ...(message.links ?? []).map((link) => link.title),
          ...(message.quotes ?? []).map((quote) => quote.text),
        ].join("\n");

    const added = quoteDrafts.add(quoteKey, {
      text,
      source: {
        itemId: message.id,
        threadId: conversation.id,
        kind: hasText ? "agent_message_markdown" : "agent_message",
        language: "",
        author:
          message.senderId === me.id
            ? me.name
            : message.senderId === "channel"
              ? (message.messengerLabel ?? "Messenger")
              : conversation.bots.find((b) => b.id === message.senderId)?.name || "Agent",
        time: message.at?.toLocaleString() ?? "",
      },
    });

    if (!added) toast("A message can carry up to 20 quotes", { tone: "error" });
    void tick().then(() => composer?.focus());
  }
</script>

<svelte:window onfocus={refreshDraft} />
<svelte:document onvisibilitychange={refreshDraft} />

<div
  data-mascot-chat
  bind:clientWidth={chatWidth}
  class={[
    "relative flex h-full min-h-0 flex-col bg-canvas [--feed-backdrop:var(--color-canvas)] [--feed-column-width:var(--bot-chat-width)]",
    className,
  ]}
  style:--feed-header-height={`${overlayHeight}px`}
  {@attach intake.zone}
>
  <div class="relative flex min-h-0 flex-1 flex-col">
    <div
      class={[direct ? "absolute inset-x-0 top-0" : "relative", "z-20 shrink-0", compact && "pointer-events-none"]}
      bind:clientHeight={headerHeight}
    >
      {#if !window.canopyConversation}<ConversationHeader
          {conversation}
          {compact}
          {subtitle}
          {onprofile}
          {syncing}
          {actions}
          state={mascotState}
          event={messageEvent}
        />{/if}
      {#if headerNotice}<div bind:clientHeight={noticeHeight}>{@render headerNotice()}</div>{/if}
    </div>
    <div class="relative min-h-0 flex-1" bind:this={timelineRegion}>
      <ChatTimeline
        bind:this={timeline}
        bind:compactHeader
        {conversation}
        {entries}
        {me}
        {directory}
        {firstUnreadId}
        {overlayHeight}
        {answering}
        {retrying}
        {policy}
        {exchangeHref}
        {onanswer}
        {onapprove}
        {onpolicy}
        {onretry}
        {onchangemodel}
        {onchangeworker}
        {onreact}
        {onroutine}
        {history}
        {loading}
        {syncing}
        top={notice}
        onreply={conversation.kind === "watch" || conversation.archived ? undefined : reply}
      >
        {#snippet placeholder()}
          {#if loading}
            <ConversationSkeleton />
          {:else if direct && !conversation.archived && !composerUnavailable && !running && !sending && composerDraft}
            <BotStarterPrompts draft={composerDraft} oninsert={focusComposer} />
          {/if}
        {/snippet}
        {#snippet footer()}
          <div bind:this={composerRegion} bind:clientHeight={composerHeight}>
            {#if conversation.kind === "direct" && !conversation.archived && conversation.bots[0]}
              {@render status?.(conversation.bots[0])}
            {/if}
            {#if archived && conversation.archived}
              {@render archived()}
            {:else if conversation.kind === "watch"}
              <WatchBar {onclose} />
            {:else}
              <BotComposer
                class="conversation-editor"
                bind:this={composer}
                bind:value={
                  () => composerDraft?.text ?? draft,
                  (value) => {
                    if (composerDraft) composerDraft.text = value;
                    else draft = value;
                  }
                }
                bind:mentions={
                  () => composerDraft?.mentions ?? draftMentions,
                  (value) => {
                    if (composerDraft) composerDraft.mentions = value;
                    else draftMentions = value;
                  }
                }
                botId={conversation.id}
                voiceMode={direct && !conversation.archived ? voiceMode : undefined}
                {quoteKey}
                placeholder={composerPlaceholder}
                sending={sending || submitting}
                {submitting}
                {running}
                {stopping}
                onstop={composerUnavailable ? undefined : onstop}
                files={composerDraft?.files}
                durable={Boolean(composerDraft)}
                disabled={composerUnavailable || Boolean(composerDraft && !composerDraft.loaded)}
                disabledReason={composerDisabledReason}
                onsend={send}
                {onattach}
              />
              {#if composerDraft?.error}<p role="status" class="px-3 pt-2 text-sm text-rose-600 dark:text-rose-400">
                  {composerDraft.error}
                </p>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={composerUnavailable || submitting || Boolean(composerDraft.files.blocker)}
                  onclick={() =>
                    void (composerDraft?.conflict ? composerDraft.sync.reload() : composerDraft?.sync.load())}
                  >{composerDraft.conflict ? "Load saved draft" : "Retry"}</Button
                >
              {/if}
            {/if}
          </div>
        {/snippet}
      </ChatTimeline>
      {#if direct && preview}
        <div
          class="pointer-events-none absolute inset-x-3 z-10"
          style:top={`${overlayHeight + 8}px`}
          style:bottom={`${composerHeight + 16}px`}
        >
          {@render preview()}
        </div>
      {/if}
    </div>
  </div>
  {#if intake.dragging}<div
      class="pointer-events-none absolute inset-2 z-30 grid place-items-center rounded-2xl border-2 border-dashed border-brand-500 bg-white/90 dark:bg-zinc-950/90"
    >
      <p>Drop files to attach</p>
    </div>{/if}
</div>
{#if conversation.kind !== "watch" && !conversation.archived}<CiteLayer
    threadId={quoteKey}
    root={timelineRegion}
    avoid={composerRegion}
  />{/if}
