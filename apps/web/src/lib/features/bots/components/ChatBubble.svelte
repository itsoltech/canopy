<script lang="ts">
  import MessageAttachments from "#lib/features/attachments/MessageAttachments.svelte";
  import type { ClassValue } from "svelte/elements";
  import { MentionKind, type ui } from "@canopy/contracts";
  import ConnectorChip from "#lib/features/connectors/ConnectorChip.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import LinkIcon from "#lib/features/messages/LinkIcon.svelte";
  import Markdown from "#lib/shared/ui/markdown/Markdown.svelte";
  import { anchorOnly } from "#lib/shared/ui/Popover.svelte";
  import type { BotAction } from "../actions.ts";
  import { fullDateLabel, timeLabel } from "../chat-timeline.ts";
  import { contextMenu } from "../context-menu.ts";
  import { structuredMentionRanges } from "../mentions.ts";
  import { retainStreamWidth } from "../stream-width.ts";
  import { messengerPreview, type ChatMessageView, type ParticipantView } from "@canopy/domain/bot-chat";
  import ActionItems from "./ActionItems.svelte";
  import BotChip from "./BotChip.svelte";
  import LinkChip from "./LinkChip.svelte";
  import MessageActions from "./MessageActions.svelte";
  import MessengerPost from "./MessengerPost.svelte";
  import MessengerMessageHeader from "./MessengerMessageHeader.svelte";
  import { botReactionOptions } from "@canopy/domain/bot-reactions";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import MessageRow from "./MessageRow.svelte";
  import MessageQuotes from "#lib/features/quotes/MessageQuotes.svelte";
  import { useQuoteDrafts } from "#lib/features/quotes/quote-drafts.svelte.ts";
  import CitationChip from "#lib/features/quotes/CitationChip.svelte";
  import WideMessagePreview from "#lib/features/messages/WideMessagePreview.svelte";
  import FindableMessagePanel from "#lib/features/threads/components/items/FindableMessagePanel.svelte";
  import { useRemembered } from "#lib/shared/ui/memory.ts";

  /**
   * One message in a run. Bots write markdown on soft grey. Your messages are plain text on the right,
   * on a dark background (light in dark mode). The corners facing the rest of the run are tighter, the avatar sits beside the last bubble and
   * the sender's name above the first (groups and watched chats). Actions (reply, copy, …) appear beside
   * the bubble on hover or focus; on touch screens a long press opens them as a menu. Slack, Telegram and
   * Discord messages open individually. Consecutive posts can share a destination heading.
   */
  let {
    message,
    fileLabels,
    sender,
    side = "start",
    mine = false,
    first = true,
    last = true,
    showTime = true,
    showName = false,
    gutter = true,
    replyToName,
    bots = [],
    conversationId,
    reactions,
    onreact,
    onreply,
    more = [],
    class: className,
  }: {
    message: ChatMessageView;
    fileLabels?: ReadonlyMap<ui.Attachment, string>;
    sender: ParticipantView | undefined;
    side?: "start" | "end";
    mine?: boolean;
    first?: boolean;
    last?: boolean;
    showTime?: boolean;
    /** The avatar column (group chats); a 1:1 chat has none. */
    gutter?: boolean;
    showName?: boolean;
    /** Name of the author of the quoted message. */
    replyToName?: string | undefined;
    /** Directory for resolving stored bot mention ids. */
    bots?: readonly ParticipantView[];
    conversationId?: string;
    /** Selected reactions when this message supports the owner's reaction action. */
    reactions?: readonly string[] | undefined;
    onreact?: ((messageId: string, emoji: string, active: boolean) => void) | undefined;
    onreply?: ((message: ChatMessageView) => void) | undefined;
    more?: readonly BotAction[];
    class?: ClassValue;
  } = $props();

  let touchMenuOpen = $state(false);
  const reactionTriggerId = $props.id();
  let pickerOpen = $state(false);
  let previewSource = $state<HTMLDivElement>();
  const activeReactions = $derived(botReactionOptions.filter(({ emoji }) => message.reactions?.includes(emoji)));

  const reactionPill = $derived([
    "inline-flex h-6 min-w-8 items-center justify-center rounded-full bg-zinc-100 px-2 text-sm dark:bg-zinc-800",
    reactions && "pointer-coarse:min-h-11 pointer-coarse:min-w-11",
  ]);

  const react = $derived(
    reactions && onreact ? (emoji: string, active: boolean) => onreact(message.id, emoji, active) : undefined,
  );

  const hasText = $derived(Boolean(message.text.trim()));
  const quoteDrafts = useQuoteDrafts();
  const replyDisabled = $derived(Boolean(message.delivery) || !quoteDrafts.accepts(`bot:${conversationId}`));
  const reply = $derived(onreply ? () => onreply(message) : undefined);
  const copy = () => void navigator.clipboard?.writeText(message.text).catch(() => undefined);

  const touchItems = $derived<BotAction[]>([
    ...(react ? [{ label: "React", icon: "face-smile" as const, onselect: () => (pickerOpen = true) }] : []),
    ...(reply && !replyDisabled ? [{ label: "Reply", icon: "arrow-uturn-left" as const, onselect: reply }] : []),
    ...(hasText ? [{ label: "Copy text", icon: "copy" as const, onselect: copy }] : []),
    ...more,
  ]);

  const end = $derived(side === "end");
  const messenger = $derived(message.messengerDirection);
  const messengerMemory = useRemembered<boolean>("messenger-message");
  let messengerOpen = $state(messengerMemory?.get() ?? false);
  const messengerBodyId = `${reactionTriggerId}-body`;

  $effect(() => messengerMemory?.set(messengerOpen));

  // botEntries gives the transient reply a separate id; settlement mounts a fresh, content-sized bubble.
  const streaming = $derived(message.id.startsWith("stream:"));

  const sentAt = $derived(message.delivery ? undefined : message.at);
  const timestamp = $derived(sentAt && fullDateLabel(sentAt));

  const inline = $derived(
    [
      ...structuredMentionRanges(message.text, message.mentions ?? [], bots).map((range) => ({
        ...range,
        connector: undefined,
        quote: undefined,
      })),
      ...(message.mentions ?? [])
        .filter((m) => m.kind === MentionKind.CONNECTOR && m.start < m.end && m.end <= message.text.length)
        .map((m) => ({ start: m.start, end: m.end, connector: m, bot: undefined, quote: undefined })),
      ...(message.quotes ?? []).flatMap((quote) =>
        quote.start !== undefined && quote.end !== undefined
          ? [{ start: quote.start, end: quote.end, quote, connector: undefined, bot: undefined }]
          : [],
      ),
    ].sort((a, b) => a.start - b.start),
  );

  const looseQuotes = $derived(message.quotes?.filter((q) => q.start === undefined) ?? []);
  const hasBody = $derived(hasText || looseQuotes.length > 0 || streaming);
  const hasExtras = $derived(Boolean(message.attachments?.length || message.links?.length));

  // Concentric with the run: the side facing a neighbour gets the small radius.
  const corners = $derived([
    "rounded-[1.25rem]",
    !first && (end ? "rounded-tr-md" : "rounded-tl-md"),
    !last && (end ? "rounded-br-md" : "rounded-bl-md"),
  ]);
</script>

{#snippet mention(index: number)}
  {@const found = inline[index]}
  {#if found?.quote}<CitationChip quote={found.quote} inverted={mine} />{:else if found?.connector}<ConnectorChip
      mention={found.connector}
    />{:else if found?.bot}<BotChip bot={found.bot} />{/if}
{/snippet}

{#snippet agentText()}
  <Markdown
    linkIcon={LinkIcon}
    text={message.text}
    {streaming}
    animateProse={streaming}
    class="min-w-0 [&_blockquote]:max-w-(--chat-prose-width) [&_ol]:max-w-(--chat-prose-width) [&_p]:max-w-(--chat-prose-width) [&_ul]:max-w-(--chat-prose-width) max-sm:[&>.markdown-table]:mx-[calc(var(--theme-space)*-3)]"
    elements={inline.length > 0 ? { ranges: inline, render: mention } : undefined}
  />
{/snippet}

{#snippet supplementalContent()}
  {#if message.links && message.links.length > 0}
    <ul role="list" class={["flex max-w-full flex-wrap gap-1.5", end && "justify-end"]}>
      {#each message.links as link (link.url)}
        <li class="max-w-full min-w-0"><LinkChip {link} /></li>
      {/each}
    </ul>
  {/if}
  {#if message.attachments?.length}<MessageAttachments
      attachments={message.attachments}
      {fileLabels}
      align={end ? "end" : "start"}
      class="w-full"
    />{/if}
{/snippet}

{#snippet messageContent()}
  {#if looseQuotes.length}<MessageQuotes
      quotes={looseQuotes}
      inverted={mine}
      class="pb-2"
    />{/if}{#if mine}{#each inline as found, index (found.start)}{message.text.slice(
        index === 0 ? 0 : inline[index - 1]!.end,
        found.start,
      )}{@render mention(index)}{/each}{message.text.slice(
      inline.at(-1)?.end ?? 0,
    )}{:else if message.senderId === "channel"}<p
      class="text-base/7 text-pretty whitespace-pre-wrap text-zinc-800 sm:text-sm/6 dark:text-zinc-200"
    >
      {message.text}
    </p>{:else}<div bind:this={previewSource} data-quote-kind="agent_message" aria-busy={streaming || undefined}>
      {@render agentText()}
    </div>{/if}
{/snippet}

{#snippet messengerContent()}
  {#if hasBody}{@render messageContent()}{/if}
  {#if hasExtras}
    <div class="grid min-w-0 gap-2" data-quote-skip>{@render supplementalContent()}</div>
  {/if}
{/snippet}

<MessageRow
  {sender}
  {side}
  {mine}
  showAvatar={last}
  avatarAlign={sender?.kind === "bot" ? "bottom" : "center"}
  showName={showName && !messenger}
  {gutter}
  class={["group/message", className]}
>
  {#snippet before()}
    {#if message.replyTo}
      <p
        class={[
          "flex items-center gap-1.5 px-3 text-sm/5 text-zinc-500 sm:text-xs/5 dark:text-zinc-400",
          mine ? "max-w-[min(85%,var(--chat-user-bubble-width))]" : "max-w-(--chat-bubble-width)",
          end && "flex-row-reverse",
        ]}
      >
        <Icon name="arrow-uturn-left" class="size-3.5 shrink-0 fill-zinc-400 dark:fill-zinc-500" />
        <span class="min-w-0 truncate select-text"
          ><span class="font-medium">{replyToName ?? "Reply"}</span>: {message.replyTo.excerpt}</span
        >
      </p>
    {/if}
  {/snippet}
  <div class={["relative flex max-w-full min-w-0 items-center gap-1", !mine && "w-full", end && "flex-row-reverse"]}>
    <DropdownMenu label="Message actions" bind:open={touchMenuOpen} placement={end ? "bottom-end" : "bottom-start"}>
      {#snippet trigger(props)}
        <div
          {...anchorOnly(props)}
          class={[
            "min-w-[var(--chat-stream-width,0px)] wrap-anywhere select-text",
            messenger
              ? [
                  "w-full max-w-[min(var(--chat-bubble-width),var(--chat-user-bubble-width))]",
                  !message.publication && "overflow-clip rounded-xl border border-zinc-950/15 dark:border-white/15",
                ]
              : hasBody
                ? [
                    "px-[calc(var(--theme-space)*4)] py-[calc(var(--theme-space)*2)]",
                    corners,
                    mine
                      ? "max-w-[min(100%,var(--chat-user-bubble-width))] bg-zinc-900 text-base/6 whitespace-pre-wrap text-white [--bot-chip-dark-target:black] [--bot-chip-light-target:white] sm:text-sm/6 dark:bg-zinc-100 dark:text-zinc-950"
                      : "w-fit max-w-(--chat-bubble-width) bg-zinc-100 text-zinc-900 dark:bg-zinc-800/80 dark:text-zinc-100 [&_pre]:my-1 [&>div]:gap-2 [&>div]:text-base/6 sm:[&>div]:text-sm/6",
                  ]
                : ["flex max-w-full flex-col gap-2", end ? "items-end" : "items-start"],
          ]}
          data-quote-item={message.id}
          data-quote-thread={conversationId}
          data-quote-author={sender?.name || "Agent"}
          data-quote-time={timestamp}
          {@attach streaming ? retainStreamWidth : undefined}
          {@attach touchItems.length
            ? contextMenu(() => {
                if (matchMedia("(pointer: coarse)").matches) touchMenuOpen = true;
              })
            : undefined}
        >
          {#if message.publication && sentAt}
            <MessengerPost
              publication={message.publication}
              at={sentAt}
              senderId={message.senderId}
              label={message.messengerLabel}
              id={messengerBodyId}
              bind:expanded={messengerOpen}
            >
              {@render messengerContent()}
            </MessengerPost>
          {:else if messenger}
            <MessengerMessageHeader
              direction={messenger}
              label={message.messengerLabel}
              preview={messengerPreview(message)}
              controls={messengerBodyId}
              bind:expanded={messengerOpen}
            />
            <FindableMessagePanel id={messengerBodyId} bind:expanded={messengerOpen}>
              {#if hasBody || hasExtras}
                <div class="grid min-w-0 grid-cols-1 gap-2 px-3 py-2 sm:px-4">
                  {@render messengerContent()}
                </div>
              {/if}
            </FindableMessagePanel>
          {:else}<span class="sr-only" data-quote-skip>{mine ? "You" : (sender?.name ?? "Unknown")}:</span
            >{#if hasBody}{@render messageContent()}{:else}{@render supplementalContent()}{/if}{/if}
        </div>
      {/snippet}
      <ActionItems actions={touchItems} />
    </DropdownMenu>
    <MessageActions
      label="Actions for this message"
      showTouchShortcut={last}
      {reactions}
      onreact={react}
      {reactionTriggerId}
      bind:pickerOpen
      onreply={reply}
      {replyDisabled}
      text={hasText || streaming || message.publication ? message.text : undefined}
      {more}
    />
    {#if !mine && !streaming && hasText}
      <WideMessagePreview source={previewSource} text={message.text}>
        <div class="grid min-w-0 gap-3">
          {#if looseQuotes.length}<MessageQuotes quotes={looseQuotes} />{/if}
          {@render agentText()}
          {@render supplementalContent()}
        </div>
      </WideMessagePreview>
    {/if}
  </div>
  {#snippet after()}
    {#if !messenger && hasBody}{@render supplementalContent()}{/if}
    {#if activeReactions.length}
      <ul
        role="list"
        aria-label={mine ? "Bot reactions" : "Your reactions"}
        class={["flex max-w-full flex-wrap items-center gap-1", end && "justify-end"]}
      >
        {#each activeReactions as { emoji, label } (emoji)}
          <li>
            {#if react}
              <button
                type="button"
                aria-label={`Remove reaction: ${label}`}
                class={[reactionPill, "font-emoji focus-ring hover:bg-zinc-200 dark:hover:bg-zinc-700"]}
                {@attach tooltip(`Remove reaction: ${label}`)}
                onclick={() => {
                  document.getElementById(reactionTriggerId)?.focus({ preventScroll: true });
                  react?.(emoji, false);
                }}>{emoji}</button
              >
            {:else}
              <span class={reactionPill} title={label}>
                <span class="font-emoji" aria-hidden="true">{emoji}</span><span class="sr-only">{label}</span>
              </span>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    {#if sentAt && !message.publication}
      <time
        datetime={sentAt.toISOString()}
        title={timestamp}
        aria-label={timestamp}
        data-quote-skip
        class={[
          showTime ? "max-w-full px-3 text-sm/5 text-muted tabular-nums sm:text-xs/4" : "sr-only",
          end && "text-right",
        ]}
      >
        {timeLabel(sentAt)}
      </time>
    {/if}
    {#if message.delivery}
      <p
        role="status"
        class={message.delivery === "failed"
          ? "flex items-center gap-1 px-3 text-sm/5 text-rose-600 sm:text-xs/5 dark:text-rose-400"
          : "px-3 text-sm/5 text-muted sm:text-xs/4"}
      >
        {#if message.delivery === "failed"}<Icon name="exclamation-circle" tone="inherit" class="size-3.5" />Delivery
          unconfirmed{:else}Sending…{/if}
      </p>
    {/if}
  {/snippet}
</MessageRow>
