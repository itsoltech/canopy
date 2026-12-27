<script lang="ts" module>
  import type { IconName } from "#lib/shared/ui/icons.ts";

  /** A line above the message: what happens to it (queued, steering into the turn, steered). */
  export interface MessageNote {
    readonly text: string;
    /** "spinner" while it is on its way. */
    readonly icon: IconName | "spinner";
    readonly tone?: "neutral" | "amber";
    readonly answer?: boolean;
  }
</script>

<script lang="ts">
  import MessageMarkdown from "#lib/features/messages/MessageMarkdown.svelte";
  import { messageRanges, type MessageShortcut } from "@canopy/client-state/message-ranges";
  import { promptTints } from "@canopy/client-state/playful";
  import { palette } from "@canopy/ui";
  import type { Snippet } from "svelte";
  import { MentionKind, type UserMessage, type ui } from "@canopy/contracts";
  import { hasPlatformNote } from "@canopy/domain";
  import AttachmentChip from "#lib/features/attachments/AttachmentChip.svelte";
  import MessageAttachments from "#lib/features/attachments/MessageAttachments.svelte";
  import FileAvailability from "#lib/features/attachments/FileAvailability.svelte";
  import MessageModel from "./MessageModel.svelte";
  import { messageModels } from "./message-models.ts";
  import MessageQuotes from "#lib/features/quotes/MessageQuotes.svelte";
  import CitationChip from "#lib/features/quotes/CitationChip.svelte";
  import { withoutPlatformNote } from "#lib/features/mentions/editor.ts";
  import MentionChip from "#lib/features/mentions/MentionChip.svelte";
  import { withoutIds } from "@canopy/domain/humanize";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import { swap } from "#lib/shared/ui/motion.ts";
  import AgentSenderLabel from "../AgentSenderLabel.svelte";
  import CompactAgentMessage from "./CompactAgentMessage.svelte";
  import ReceivedAgentMessage from "./ReceivedAgentMessage.svelte";
  import { useThreadDirectory } from "../../thread-directory.ts";

  /**
   * A message you (or another agent, over the agent bus) wrote: the input of a turn, or one steered into
   * it while it ran. `note` says what happens to it; `pending` dims it until it reaches the agent. `files`: the
   * message's attachments (badges where the user placed them, the rest as images and file chips under the text); `quotes`: passages of the thread it quotes, in
   * the text at their ranges (older quotes above it); `details` goes inside the bubble (e.g. the full text the agent received with the
   * platform note). `sender`: the thread whose agent wrote it (send_message), named like a turn from an agent; an
   * agent's message folds to its first line (AgentMessageBubble).
   */
  let {
    message,
    shortcuts,
    note,
    pending = false,
    itemId = "",
    files = [],
    quotes = [],
    details,
    sender,
  }: {
    message: Pick<UserMessage, "text" | "authorAgentId" | "attachments"> & { mentions?: UserMessage["mentions"] };
    shortcuts?: readonly MessageShortcut[] | undefined;
    note?: MessageNote | undefined;
    pending?: boolean;
    itemId?: string;
    files?: readonly ui.Attachment[];
    quotes?: readonly ui.Quote[];
    details?: Snippet | undefined;
    sender?: ui.AgentSender | undefined;
  } = $props();

  const fromAgent = $derived(Boolean(message.authorAgentId || sender));
  const directory = useThreadDirectory();

  // With mentions the chips render; the platform's note in front (threads, files) is the agent's, not shown here.
  const shown = $derived(
    message.mentions?.length ? withoutPlatformNote({ text: message.text, mentions: [...message.mentions] }) : undefined,
  );

  const body = $derived(shown?.text ?? (hasPlatformNote(message.text) ? withoutIds(message.text) : message.text));

  // Files placed in the text show there; only the others go under the bubble.
  const placed = $derived(
    new Set((shown?.mentions ?? []).flatMap((m) => (m.kind === MentionKind.ATTACHMENT ? [m.name] : []))),
  );

  const models = messageModels();
  const attachedModels = $derived(pending || fromAgent ? [] : models.attachments(files));
  const loose = $derived(files.filter((f) => !placed.has(f.id) && !attachedModels.includes(f)));
  const looseQuotes = $derived(quotes.filter((q) => q.start === undefined));

  const inline = $derived(messageRanges(body, { mentions: shown?.mentions ?? [], quotes }, shortcuts));
</script>

{#if fromAgent && note && !note.answer}
  <CompactAgentMessage
    {sender}
    threadId={message.authorAgentId}
    {note}
    {pending}
    text={body || quotes[0]?.text || ""}
    previewFallback={loose[0]?.name}
  >
    {#if loose.length > 0}<MessageAttachments attachments={loose} />{/if}
    {@render content()}
    {@render attachmentCount()}
  </CompactAgentMessage>
{:else}
  <div class="flex flex-col items-end gap-1">
    {#if fromAgent || note}
      <p
        role={pending ? "status" : undefined}
        class={[
          "flex max-w-full flex-wrap items-center justify-end gap-x-1.5 gap-y-1 text-sm/5 sm:text-xs/5",
          note?.tone === "amber"
            ? "text-amber-700 dark:text-amber-400"
            : fromAgent || note?.answer
              ? "text-violet-700 dark:text-violet-400"
              : "text-zinc-500 dark:text-zinc-400",
        ]}
      >
        <!-- A steer's note changes as it travels (sending, accepted, delivered): each state swaps in. -->
        {#key note?.text}
          <span class="flex max-w-full min-w-0 items-center justify-end gap-1" in:swap>
            {#if fromAgent && note?.answer}
              <AgentSenderLabel
                verb={note.text}
                threadId={sender?.threadId || message.authorAgentId}
                {sender}
                leading={sender?.botId ? undefined : noteIcon}
              />
            {:else}
              {@render noteIcon()}
              <span class="min-w-0">{[fromAgent && "From an agent", note?.text].filter(Boolean).join(" · ")}</span>
            {/if}
          </span>
        {/key}
      </p>
    {/if}
    {#if loose.length > 0}
      <MessageAttachments attachments={loose} class={[pending && "opacity-70"]} />
    {/if}
    {#if fromAgent && (message.text.trim() || details || quotes.length > 0)}
      <ReceivedAgentMessage
        text={body || quotes[0]?.text || ""}
        rich={quotes.length > 0 || Boolean(details)}
        {pending}
        class={[pending && "opacity-70"]}
      >
        {@render content()}
      </ReceivedAgentMessage>
    {:else if message.text.trim() || details || quotes.length > 0}
      <div
        data-quote-kind={pending || directory.readOnly || !directory.currentId ? undefined : "text_selection"}
        data-quote-author="You"
        data-quote-item={itemId}
        data-quote-thread={directory.currentId}
        class={[
          "relative max-w-[min(85%,42rem)] rounded-2xl rounded-br-md theme-message-padding text-base/6 break-words sm:text-sm/6",
          note?.answer
            ? "bg-violet-50 text-violet-950 ring-1 ring-violet-600/10 ring-inset dark:bg-violet-400/10 dark:text-violet-50 dark:ring-violet-400/20"
            : "bg-zinc-100 text-zinc-950 dark:bg-white/10 dark:text-white",
          pending && "opacity-70",
        ]}
      >
        {@render content()}
      </div>
    {/if}
    {@render attachmentCount()}
    {#if !pending && !fromAgent}
      {#each models.paths(shown?.mentions) as path (path)}
        <MessageModel {path} {itemId} />
      {/each}
      {#each attachedModels as attachment (attachment.id)}
        <FileAvailability entityId={attachment.id} name={attachment.name} class="w-full max-w-[42rem]">
          <MessageModel path={attachment.name} {attachment} />
        </FileAvailability>
      {/each}
    {/if}
  </div>
{/if}

{#snippet attachmentCount()}
  {#if files.length === 0 && message.attachments.length > 0}
    <p class="flex items-center gap-1 text-sm/5 text-zinc-500 sm:text-xs/5 dark:text-zinc-400">
      <Icon name="photo" class="size-3.5" />{message.attachments.length}
      {message.attachments.length === 1 ? "attachment" : "attachments"}
    </p>
  {/if}
{/snippet}

{#snippet content()}
  {#if looseQuotes.length > 0}<MessageQuotes quotes={looseQuotes} class={[message.text.trim() && "mb-2"]} />{/if}
  {#if message.text.trim()}
    <MessageMarkdown
      text={body}
      {pending}
      inBubble
      breaks
      elements={inline.length ? { ranges: inline, render: inlineElement } : undefined}
      class="text-inherit dark:text-inherit [&_.mention-chip]:mx-px"
    />
  {/if}
  {@render details?.()}
{/snippet}

{#snippet noteIcon()}
  {#if note?.icon === "spinner"}<Spinner class="size-3.5 shrink-0" />{:else}<Icon
      name={note?.icon ?? "sparkles"}
      tone={note?.answer ? "inherit" : "muted"}
      class="size-3.5 shrink-0"
    />{/if}
{/snippet}

{#snippet inlineElement(index: number)}
  {@const element = inline[index]}
  {#if element && "kind" in element}
    {#each promptTints(element, body) as { from, to, tint } (from)}<span
        class="underline decoration-dotted underline-offset-2"
        style:color={`light-dark(${palette[tint][700]}, ${palette[tint][300]})`}>{body.slice(from, to)}</span
      >{/each}
  {:else if element?.quote}
    <CitationChip quote={element.quote} />
  {:else if element?.mention}
    {@const mention = element.mention}
    {#if mention.kind === MentionKind.ATTACHMENT}
      <AttachmentChip {mention} file={files.find((f) => f.id === mention.name)} />
    {:else}
      <MentionChip {mention} />
    {/if}
  {/if}
{/snippet}
