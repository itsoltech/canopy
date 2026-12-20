<script lang="ts">
  import { watchFindings } from "#lib/features/bot-rooms/finish-findings.svelte.ts";
  import FinishFinding from "#lib/features/bot-rooms/FinishFinding.svelte";
  import { untrack, type Snippet } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import FeedFold from "#lib/shared/ui/FeedFold.svelte";
  import {
    answeredQuestions,
    attachmentLabels,
    ChatEventGroups,
    containsChatMessage,
    visibleChatRows,
    type BotTimelineRow,
  } from "@canopy/domain/bot-chat";
  import VirtualFeed from "#lib/shared/ui/virtual/VirtualFeed.svelte";
  import type { FeedViewport } from "#lib/shared/ui/virtual/viewport.ts";
  import type { FeedScrollMemory } from "#lib/shared/ui/virtual/feed-scroll-memory.svelte.ts";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import {
    timeLabel,
    estimateChatRow,
    layoutChat,
    repeatsTime,
    replacesChatTail,
    type ExchangeSegment,
  } from "../chat-timeline.ts";
  import { formatLocalDateTime } from "#lib/shared/format.ts";
  import AnswerBubble from "./AnswerBubble.svelte";
  import type { BotAction } from "../actions.ts";
  import type { ChatHistory } from "../chat-history.ts";
  import type { ChatEntry, ChatMessageView, ConversationView, ParticipantView } from "@canopy/domain/bot-chat";
  import ApprovalCard, { type ApprovalAnswer, type ApprovalPolicy } from "./ApprovalCard.svelte";
  import BrowserHandoffCard from "./BrowserHandoffCard.svelte";
  import { localId } from "#lib/features/preview/browser-control.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import ChatBubble from "./ChatBubble.svelte";
  import ChatDateLine from "./ChatDateLine.svelte";
  import ChatErrorLine from "./ChatErrorLine.svelte";
  import ChatEventLine from "./ChatEventLine.svelte";
  import ConnectorSetupCard from "./ConnectorSetupCard.svelte";
  import ExchangeLine from "./ExchangeLine.svelte";
  import MessageRow from "./MessageRow.svelte";
  import QuestionCard from "./QuestionCard.svelte";
  import UnreadDivider from "./UnreadDivider.svelte";
  import VaultRequestCard from "../vault/VaultRequestCard.svelte";
  import { localBot } from "../vault/vault.ts";

  /**
   * The entries of a conversation, laid out by `layoutChat`: time separators, the "New" divider, runs of
   * bubbles, bot ⇄ bot markers, cards and failures. The shared feed renders around the viewport and anchors it when older messages arrive.
   */
  let {
    conversation,
    entries,
    me,
    directory = [],
    firstUnreadId,
    overlayHeight,
    compactHeader = $bindable(false),
    answering = {},
    retrying = false,
    policy,
    exchangeHref,
    onanswer,
    onapprove,
    onpolicy,
    onretry,
    onchangemodel,
    onchangeworker,
    onreact,
    onroutine,
    onreply,
    history,
    loading,
    syncing,
    top,
    placeholder,
    footer,
  }: {
    conversation: ConversationView;
    entries: readonly ChatEntry[];
    me: ParticipantView;
    /** Other bots you have: names and avatars in markers, mentions in messages. */
    directory?: readonly ParticipantView[];
    firstUnreadId?: string | undefined;
    compactHeader?: boolean;
    overlayHeight: number;
    /** Question or approval id → answer being sent. */
    answering?: Readonly<Record<string, string>>;
    retrying?: boolean;
    policy?: ApprovalPolicy | undefined;
    exchangeHref?: ((segment: ExchangeSegment) => string) | undefined;
    onanswer?: ((questionId: string, optionId: string) => void) | undefined;
    onapprove?: ((approvalId: string, answer: ApprovalAnswer) => void) | undefined;
    onpolicy?: ((policy: ApprovalPolicy) => void) | undefined;
    onretry?: (() => void) | undefined;
    onchangemodel?: (() => void) | undefined;
    onchangeworker?: (() => void) | undefined;
    onroutine?: ((message: ChatMessageView) => void) | undefined;
    onreact?: ((messageId: string, emoji: string, active: boolean) => void) | undefined;
    onreply?: ((message: ChatMessageView) => void) | undefined;
    history?: ChatHistory | undefined;
    loading: boolean;
    syncing: boolean;
    top?: Snippet | undefined;
    placeholder: Snippet;
    footer: Snippet;
  } = $props();

  const findings = watchFindings("bot", () =>
    history && conversation.kind === "direct" && !conversation.nodeId && !conversation.archived
      ? conversation.id
      : undefined,
  );

  const watching = $derived(conversation.kind === "watch");

  const participants = $derived(
    new Map<string, ParticipantView>([
      [me.id, me],
      ...directory.map((b) => [b.id, b] as const),
      ...conversation.bots.map((b) => [b.id, b] as const),
    ]),
  );

  const bots = $derived([...participants.values()].filter((p) => p.kind === "bot"));

  const eventGroups = new ChatEventGroups();
  const openGroups = new SvelteSet<string>();

  const layout = $derived(layoutChat({ entries, participants, me: me.id, kind: conversation.kind, firstUnreadId }));
  const fileLabels = $derived(attachmentLabels(layout, timeLabel, formatLocalDateTime));

  const answers = $derived(
    answeredQuestions(layout, conversation.kind === "direct" ? conversation.bots[0]?.id : undefined),
  );

  const grouped = $derived(eventGroups.layout(layout, (id) => answers.replies.has(id)));

  const rows = $derived(loading ? [] : visibleChatRows(grouped, openGroups));

  const rowKey = (row: BotTimelineRow) => row.id;

  const group = (row: BotTimelineRow) =>
    row.kind === "message" && row.message.publication && !row.first ? "publication" : row.kind;

  const nameOf = (id: string) => participants.get(id)?.name;

  let feed: ReturnType<typeof VirtualFeed<BotTimelineRow>> | undefined;
  let atEnd = $state(true);

  $effect(() => {
    if (atEnd) compactHeader = false;
  });

  let approachingHistory = $state(false);
  let historyViewport = $state.raw<{ start: number; before: bigint }>();
  const firstMessageId = $derived(history?.snapshot?.messages[0]?.id);

  function toggleEvents(id: string) {
    feed?.keep(id);

    if (openGroups.has(id)) openGroups.delete(id);
    else openGroups.add(id);
  }

  const historyRow = $derived(
    Math.max(
      0,
      rows.findIndex((row) => !!firstMessageId && containsChatMessage(row, firstMessageId)),
    ),
  );

  // Approval cards can be older than the first paged message. Fetch before the reader crosses that boundary.
  const rememberViewport = (viewport: FeedViewport) => {
    const snapshot = history?.snapshot;

    if (snapshot?.historyHasMore) historyViewport = { start: viewport.start, before: snapshot.historyBeforeSeq };
  };

  $effect(() => {
    const current = history;

    if (loading || syncing || !current || current.loadingOlder || current.historyError) return;
    const snapshot = current.snapshot;

    if (!snapshot?.historyHasMore || (!atEnd && !approachingHistory)) return;

    if (historyViewport?.before !== snapshot.historyBeforeSeq || historyViewport.start > historyRow + 6) return;
    const { start } = historyViewport;

    untrack(() => {
      // A large keyboard scroll may reach unmounted content in one step. Hold its first measured row
      // before the response can add another page, and wait for fresh reader movement after a prepend.
      const anchor = rows[start]?.kind === "date" ? rows[start + 1] : rows[start];

      if (!atEnd && anchor) feed?.keep(anchor.id);
      approachingHistory = false;
      void current.loadOlder();
    });
  });

  const scrollMemory = untrack((): FeedScrollMemory | undefined =>
    firstUnreadId
      ? {
          initial: {
            mode: "anchor",
            key: `unread:${firstUnreadId}`,
            get offset() {
              return -overlayHeight;
            },
          },
          save() {},
        }
      : undefined,
  );

  export const reveal = (id: string) => feed?.reveal(id, overlayHeight) ?? Promise.resolve(false);
  export const followLatest = () => feed?.jumpToLatest();

  function messageActions(message: ChatMessageView): BotAction[] {
    if (
      !onroutine ||
      conversation.kind !== "direct" ||
      conversation.archived ||
      message.senderId !== conversation.id ||
      message.messengerDirection ||
      message.id.startsWith("stream:") ||
      !message.text.trim()
    )
      return [];

    return [
      {
        label: "Turn into routine",
        icon: "arrow-path-rounded-square",
        disabled: syncing,
        onselect: () => onroutine?.(message),
      },
    ];
  }

  const approvalAnswering = (value: string | undefined) =>
    value === "approve" || value === "discard" || value === "edit" ? value : undefined;
</script>

<VirtualFeed
  bind:this={feed}
  bind:atEnd
  {rows}
  key={rowKey}
  {group}
  estimate={estimateChatRow}
  replacesTail={replacesChatTail}
  {scrollMemory}
  busy={loading || history?.loadingOlder}
  {loading}
  label="Conversation"
  {top}
  {placeholder}
  {footer}
  onviewport={rememberViewport}
  onreaderscroll={({ up, distance }) => {
    if (distance > overlayHeight && overlayHeight > 0) compactHeader = true;
    else if (distance < overlayHeight / 2) compactHeader = false;
    if (up > 0 && !history?.loadingOlder) approachingHistory = true;
  }}
>
  {#snippet row(row: BotTimelineRow, index: number)}
    {#if row.kind === "date"}
      {@const next = rows[index + 1]?.kind === "unread" ? rows[index + 2] : rows[index + 1]}
      <div class={["pb-2", index > 0 && "pt-6"]}>
        <ChatDateLine
          at={row.at}
          afterPause={row.afterPause ?? false}
          class={row.afterPause && next?.kind === "message" ? "sr-only" : ""}
        />
      </div>
    {:else if row.kind === "unread"}
      <div class="pt-4 pb-1"><UnreadDivider /></div>
    {:else if row.kind === "event-group"}
      <FeedFold open={openGroups.has(row.id)} ontoggle={() => toggleEvents(row.id)} class="py-1">
        <span class="font-medium tabular-nums"
          >{openGroups.has(row.id) ? "Hide" : "Show"} {row.events.length.toLocaleString("en")} events</span
        >
      </FeedFold>
    {:else if row.kind === "event"}
      {@const answer = answers.replies.get(row.id)}
      {#if answer}
        <div class="pt-3"><AnswerBubble {answer} {reveal} /></div>
      {:else if row.event.browserHandoffId && row.event.browserThreadId && conversation.kind === "direct" && !conversation.archived && localBot(conversation.id, conversation.nodeId) && localId(row.event.browserThreadId) && localId(row.event.browserHandoffId)}
        <div class="pt-3">
          {#key conversation.id + ":" + row.event.browserThreadId + ":" + row.event.browserHandoffId}
            <BrowserHandoffCard
              threadId={row.event.browserThreadId}
              requestId={row.event.browserHandoffId}
              purpose={row.event.text}
            />
          {/key}
        </div>
      {:else if row.event.vaultRequestId && conversation.kind === "direct" && !conversation.archived && localBot(conversation.id, conversation.nodeId)}
        <div class="pt-3">
          {#key conversation.id + ":" + row.event.vaultRequestId}
            <VaultRequestCard
              botId={conversation.id}
              botName={conversation.bots[0]?.name || conversation.id}
              requestId={row.event.vaultRequestId}
            />
          {/key}
        </div>
      {:else if row.event.connectorSetupAccountId && conversation.kind === "direct" && !conversation.archived}
        <div class="pt-3">
          {#key conversation.id}
            <ConnectorSetupCard {conversation} accountId={row.event.connectorSetupAccountId} />
          {/key}
        </div>
      {:else}
        <div class="py-2"><ChatEventLine event={row.event} /></div>
      {/if}
    {:else if row.kind === "exchanges"}
      <div class="py-2">
        <ExchangeLine segments={row.segments} hrefOf={(segment) => exchangeHref?.(segment) ?? "#"} />
      </div>
    {:else if row.kind === "error"}
      <div class="pt-3">
        <ChatErrorLine
          error={row.error}
          sender={row.sender}
          {retrying}
          onretry={watching ? undefined : onretry}
          onchangemodel={watching ? undefined : onchangemodel}
          onchangeworker={watching ? undefined : onchangeworker}
        />
      </div>
    {:else if row.kind === "question"}
      <div class="pt-3">
        <MessageRow
          sender={row.sender}
          showName={conversation.kind !== "direct"}
          gutter={conversation.kind !== "direct"}
          state={row.question.answer || row.question.expired ? "done" : "waiting"}
        >
          <QuestionCard
            question={row.question}
            answeredInChat={answers.questions.has(row.id)}
            answering={answering[row.question.id]}
            onanswer={watching || !onanswer ? undefined : (optionId) => onanswer(row.question.id, optionId)}
          />
        </MessageRow>
      </div>
    {:else if row.kind === "approval"}
      <div class="pt-3">
        <MessageRow
          sender={row.sender}
          showName={conversation.kind !== "direct"}
          gutter={conversation.kind !== "direct"}
          state={row.approval.status === "pending" ? "waiting" : "done"}
        >
          <ApprovalCard
            approval={row.approval}
            botName={row.sender?.name}
            answering={approvalAnswering(answering[row.approval.id])}
            onanswer={watching || !onapprove ? undefined : (answer) => onapprove(row.approval.id, answer)}
            {policy}
            {onpolicy}
          />
        </MessageRow>
      </div>
    {:else if row.kind === "message"}
      {@const reactions =
        conversation.kind === "direct" && !conversation.archived && !row.mine ? row.message.reactions : undefined}
      <div class={row.message.publication ? (row.first && index > 0 ? "pt-6" : "") : row.first ? "pt-3" : "pt-1"}>
        {#if findings().some((finding) => finding.correctionEntryId === row.message.id)}
          <p class="mb-1 text-sm font-medium text-muted">Correction</p>
        {/if}
        <ChatBubble
          conversationId={conversation.id}
          message={row.message}
          {fileLabels}
          sender={row.sender}
          side={row.side}
          mine={row.mine}
          first={row.first}
          last={row.last}
          showTime={!repeatsTime(row.message, rows[index + 1])}
          showName={row.showName}
          gutter={conversation.kind !== "direct"}
          {bots}
          replyToName={row.message.replyTo ? nameOf(row.message.replyTo.senderId) : undefined}
          {reactions}
          {onreact}
          onreply={watching ? undefined : onreply}
          more={messageActions(row.message)}
        />
        {#each findings().filter((finding) => finding.originalEntryId === row.message.id) as finding (finding.id)}
          <div class="mt-2"><FinishFinding {finding} /></div>
        {/each}
      </div>
    {/if}
  {/snippet}
</VirtualFeed>

{#if history?.historyError || history?.loadingOlder}
  <div
    class="pointer-events-none absolute inset-x-0 top-[calc(var(--feed-header-height,0px)+--spacing(2))] z-10 flex justify-center px-4"
  >
    <div
      class="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-x-2 rounded-xl bg-surface px-3 py-1.5 text-center text-sm text-muted shadow-sm ring-1 ring-divider"
    >
      {#if history.historyError}
        <p role="status">{history.historyError}</p>
        <Button size="sm" variant="ghost" onclick={() => void history?.loadOlder()}>Try again</Button>
      {:else}
        <p role="status" class="flex items-center gap-2"><Spinner />Loading earlier messages…</p>
      {/if}
    </div>
  </div>
{/if}
