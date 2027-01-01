<script lang="ts">
  import ComposerAside from "#lib/features/playful/ComposerAside.svelte";
  import PromptEffect from "#lib/features/playful/PromptEffect.svelte";
  import { briefLine } from "#lib/features/playful/aside.svelte.ts";
  import { promptAnimation } from "#lib/features/playful/prompt.svelte.ts";
  import { idleDelay } from "@canopy/client-state/playful";
  import type { Snippet } from "svelte";
  import type { Attachment } from "svelte/attachments";
  import type { ClassValue } from "svelte/elements";
  import { keybindings } from "#lib/features/commands/keybindings.svelte.ts";
  import Input from "#lib/shared/ui/Input.svelte";
  import HintIcon from "#lib/shared/ui/HintIcon.svelte";
  import { MentionKind, type Mention, type ui } from "@canopy/contracts";
  import { issueMention } from "@canopy/domain/mentions";
  import { filesOf, type AttachmentDraft } from "#lib/features/attachments/draft.svelte.ts";
  import { pastedFiles, UNREACHABLE_FILES } from "#lib/features/attachments/clipboard.ts";
  import { useFileIntake } from "#lib/features/attachments/file-intake.svelte.ts";
  import EditorAttachmentPreview from "#lib/features/attachments/EditorAttachmentPreview.svelte";
  import { chipOf, showUploads } from "#lib/features/attachments/inline-chip.ts";
  import ComposerPlusMenu from "#lib/features/mentions/ComposerPlusMenu.svelte";
  import { restoreCaret } from "#lib/features/mentions/caret.ts";
  import { trimValue, type EditorControls, type TriggerChar } from "#lib/features/mentions/editor.ts";
  import type { MentionData } from "#lib/features/mentions/kinds.ts";
  import MentionEditor from "#lib/features/mentions/MentionEditor.svelte";
  import type { MentionSources } from "#lib/features/mentions/sources.svelte.ts";
  import { mentionsToWire } from "#lib/features/mentions/wire.ts";
  import ComposerActions from "./ComposerActions.svelte";
  import ComposerFold from "./ComposerFold.svelte";
  import type { ComposerActivity } from "./composer-compaction.ts";
  import { useConversationStop } from "#lib/features/desktop/conversation-stop.svelte.ts";
  import { tick } from "svelte";
  import type { github } from "@canopy/contracts";
  import { composerPending } from "@canopy/client-state/composer-pending";
  import ComposerPending from "./ComposerPending.svelte";
  import { isWorkspaceFileDrag, workspaceFileDrag } from "#lib/features/workspace/file-drag.ts";

  export async function acceptContext(context: github.PullRequestContextResponse) {
    if (!draft || !context.attachment) return;
    const file = draft.accept(context.attachment, context.scope);

    if (context.prompt) value = `${value}${value ? "\n\n" : ""}${context.prompt}`;
    await tick();
    editor?.insertChips([chipOf(file)]);
    editor?.focus();
  }

  export function focus(atEnd = false) {
    editor?.focus();

    if (atEnd && editor?.root) restoreCaret(editor.root, undefined);
  }

  /** Starts the message with `lead` and the issue's mention; text already typed stays and gets the mention alone. */
  export function useIssueSuggestion(issue: ui.IssueSearchMatch, lead = "Work on ") {
    const typed = value.trim().length > 0 || mentions.length > 0;

    editor?.insertChips([issueMention({ ...issue, description: "" })], undefined, typed ? "" : lead);
  }

  /** Editable text a page hands over, such as a pull request URL: after `lead` in an empty box, else at its end. */
  export function useSeedText(text: string, lead = "") {
    const typed = value.trim().length > 0 || mentions.length > 0;

    focus(true);
    document.execCommand("insertText", false, typed ? ` ${text}` : `${lead}${text}`);
  }

  /**
   * Message box: a growing text field and a bottom row with `controls` (pills) and a round
   * send button. An empty box offers Stop with `onstop` or Continue with `oncontinue`.
   * Enter submits the surrounding form, Shift+Enter adds a line. `meta` renders under the box.
   * With `onqueue` (a turn runs) a typed message has two ways: submitting steers it into the running
   * turn (Enter, the "Steer" button), `onqueue` keeps it for the next turn (Mod+Enter, the button's menu).
   * With `primary = "queue"` (queueing on) the two swap: Enter queues, Mod+Enter (`onalternate`) steers.
   * `canSend = false` keeps the box editable but holds the message (say why next to it); `disabled` locks both.
   * The send button eases to its new width, so the pills glide aside.
   * Attachments (`draft`): files dropped on the box or pasted into it (screenshots, copied images, files copied in a
   * file manager), pasted anywhere in the window or dropped on it (`FileIntake`) or picked from the "+" menu become badges in the text at the caret (docs/ui-api.md, "Załączniki w tekście"); each badge
   * shows its upload, a tap previews it (an image in the Lightbox, a file's card), and a file goes with its badge.
   * With files a message may go without text.
   * Mentions (`sources`, docs/ui-api.md "Wzmianki"): the text field takes "/", "$", "@" and "#" chips
   * (MentionEditor); `mentions` are their ranges in `value`. The "+" menu offers the same triggers.
   * In a form, `name` submits the trimmed text and `mentions` (protobuf JSON) for a plain form post.
   * `fileThreadId` accepts Files tree drags from that thread as `@` file mentions, without uploading the file.
   * Block-level elements of the draft (attachments; quotes) render above the text: `elements` goes there, and
   * `elementCount` says how many it holds — with any, a message may go without text (and steer).
   */
  let {
    value = $bindable(""),
    mentions = $bindable([]),
    name = "message",
    label = "Message",
    placeholder = "Ask anything…",
    disabled = false,
    readonly = false,
    stopDisabled = false,
    canSend = true,
    blockedReason,
    deliveryNotice,
    sending = false,
    stopping = false,
    autofocus = false,
    onstop,
    oncontinue,
    oncancel,
    onqueue,
    primary = "steer",
    onalternate,
    queueNext = false,
    controls,
    context,
    header,
    drafts,
    meta,
    draft,
    sources,
    fileThreadId,
    idleSince,
    casualPlaceholder = false,
    elements,
    elementCount = 0,
    quoteKey,
    allowEmpty = false,
    sendLabel = "Send",
    newThread = false,
    answer = false,
    progressHref,
    secret = false,
    shell = false,
    shellUnavailable,
    compact = false,
    panelsLabel,
    onexpand,
    ongoal,
    class: className,
  }: {
    value?: string;
    mentions?: Mention[];
    name?: string;
    label?: string;
    placeholder?: string;
    disabled?: boolean;
    readonly?: boolean;
    stopDisabled?: boolean;
    canSend?: boolean;
    blockedReason?: string | undefined;
    deliveryNotice?: string | undefined;
    sending?: boolean;
    stopping?: boolean;
    autofocus?: boolean;
    onstop?: (() => void) | undefined;
    oncancel?: (() => void) | undefined;
    oncontinue?: (() => void) | undefined;
    onqueue?: (() => void) | undefined;
    /** What Enter does while a turn runs (submitting the form); Mod+Enter does the other (`onqueue` / `onalternate`). */
    primary?: "steer" | "queue";
    /** Queueing on: steer the message (Mod+Enter, the button's menu). */
    onalternate?: (() => void) | undefined;
    /** A running turn only accepts messages for the next turn. */
    queueNext?: boolean;
    controls?: Snippet;
    context?: Snippet;
    header?: Snippet;
    drafts?: Snippet;
    meta?: Snippet;
    draft?: AttachmentDraft | undefined;
    sources?: MentionSources | undefined;
    /** Workspace file drags may only mention files from this thread. */
    fileThreadId?: string | undefined;
    idleSince?: number | undefined;
    casualPlaceholder?: boolean;
    elements?: Snippet;
    elementCount?: number;
    quoteKey?: string;
    allowEmpty?: boolean;
    sendLabel?: string;
    /** A new thread keeps the send action in the toolbar so its full label can wrap with the model controls. */
    newThread?: boolean;
    answer?: boolean;
    progressHref?: string | undefined;
    secret?: boolean;
    /** Owner thread composers only; bots and other text inputs keep their existing semantics. */
    shell?: boolean;
    shellUnavailable?: string | undefined;
    compact?: boolean;
    panelsLabel?: string | undefined;
    onexpand?: ((activity?: ComposerActivity) => void) | undefined;
    /** "Set a goal" in the "+" menu. */
    ongoal?: (() => void) | undefined;
    class?: ClassValue;
  } = $props();

  const triggerHint = $derived([
    "/ commands",
    "$ skills",
    sources?.offersRoles ? "@ roles and files" : "@ files",
    "# issues, PRs and threads",
  ]);

  const shellMode = $derived(shell && value.startsWith("!"));
  const triggers: ReadonlySet<TriggerChar> = $derived(new Set(shellMode ? [] : ["/", "$", "@", "#"]));
  const trimmed = $derived(trimValue({ text: value, mentions }));

  // The empty composer lists what each trigger character does.
  const hint = $derived(shell && sources ? (shellUnavailable ? triggerHint : [...triggerHint, "! shell"]) : undefined);

  const primaryShortcut = $derived(keybindings.get("composer:send")[0]);
  const alternateShortcut = $derived(keybindings.get("composer:alternate")[0]);
  const id = $props.id();
  const hasFiles = $derived((draft?.attached.length ?? 0) > 0);
  const pending = $derived(composerPending(0, draft?.attached.length ?? 0, mentions));

  const hasContent = $derived(
    (shellMode ? Boolean(value.slice(1).trim()) : Boolean(value.trim())) || hasFiles || elementCount > 0 || allowEmpty,
  );

  // A shell command goes alone: its badges (files, mentions) and quotes hold it, the hint by "+" says why.
  const shellBlocker = $derived(
    shellMode && !shellUnavailable && (hasFiles || elementCount > 0 || mentions.length > 0)
      ? "Remove attachments, quotes and mentions to send a shell command."
      : undefined,
  );

  const attachmentHint = $derived(draft?.notice ?? shellBlocker ?? (draft?.uploading ? undefined : draft?.blocker));

  const deliveryBlocker = $derived(
    (shellMode ? shellUnavailable : undefined) ??
      blockedReason ??
      shellBlocker ??
      draft?.blocker ??
      (disabled ? "Messaging is unavailable for this thread." : !canSend ? "Sending is unavailable." : undefined),
  );

  const sendBlocker = $derived(
    deliveryBlocker ??
      (hasContent
        ? undefined
        : answer
          ? "Add an answer to submit."
          : oncancel
            ? "Write a message or add an attachment to save."
            : "Write a message or add an attachment to send."),
  );

  /** Files become badges at the caret (`point`: where they were dropped). */
  const onfiles = $derived(
    draft && !readonly && !disabled
      ? (files: File[], point?: { x: number; y: number }) => editor?.insertChips(draft.add(files).map(chipOf), point)
      : undefined,
  );

  // A file goes with its badge: the draft follows the badges the text holds.
  $effect(() => draft?.place(mentions));

  // Each badge shows its file's upload; again after the text is rendered anew.
  $effect(() => {
    void value;
    void mentions;
    const states = draft?.files.map((f) => `${f.key}:${f.status}:${f.progress}`).join("|");
    const root = editor?.root;

    if (draft && root && states !== undefined) showUploads(root, (key) => draft.file(key));
  });

  /** A paste brings back only badges of files this draft has. */
  const acceptChip = (m: MentionData) => m.kind !== MentionKind.ATTACHMENT || Boolean(draft?.file(m.name));

  const editablePrompt = $derived(shell && !secret && !answer && !disabled && !readonly && !compact);
  const available = $derived(editablePrompt && !oncancel);
  const emptyPrompt = $derived(available && !value && !hasContent && !onstop && !deliveryBlocker);

  const animation = promptAnimation(
    () => editablePrompt && !shellMode,
    () => editor?.root,
  );

  const example = briefLine(() =>
    emptyPrompt && (casualPlaceholder || (idleSince !== undefined && Date.now() < idleSince + idleDelay))
      ? "placeholder"
      : undefined,
  );

  const stopMode = $derived(Boolean(onstop) && !hasContent);

  useConversationStop(() =>
    onstop && !stopDisabled ? { label: "Stop the turn", run: onstop, busy: stopping } : undefined,
  );

  const steerMode = $derived(Boolean(onqueue) && !stopMode && hasContent);
  let dragging = $state(false);
  const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;

  const canMentionFile = $derived(Boolean(fileThreadId && sources && !disabled && !readonly && !secret && !shellMode));

  function mentionFile(path: string, point?: { x: number; y: number }) {
    onexpand?.("drop");
    editor?.insertChips([{ kind: MentionKind.FILE, name: path, label: "", path: "", source: "", isDir: false }], point);
  }

  function ondragover(event: DragEvent) {
    if (isWorkspaceFileDrag(event.dataTransfer)) {
      event.preventDefault();
      dragging = canMentionFile && Boolean(workspaceFileDrag(event.dataTransfer, fileThreadId));

      if (event.dataTransfer) event.dataTransfer.dropEffect = dragging ? "copy" : "none";

      if (dragging) onexpand?.("drop");

      return;
    }

    if (!onfiles || !carriesFiles(event)) return;
    event.preventDefault();
    dragging = true;
    onexpand?.("drop");
  }

  function ondrop(event: DragEvent) {
    dragging = false;

    if (isWorkspaceFileDrag(event.dataTransfer)) {
      event.preventDefault();
      const file = canMentionFile ? workspaceFileDrag(event.dataTransfer, fileThreadId, true) : undefined;

      if (file) mentionFile(file.path, { x: event.clientX, y: event.clientY });

      return;
    }

    if (!onfiles || !carriesFiles(event)) return;
    event.preventDefault();
    onexpand?.("drop");
    onfiles(filesOf(event.dataTransfer), { x: event.clientX, y: event.clientY });
  }

  function onpaste(event: ClipboardEvent) {
    onexpand?.("paste");

    if (!onfiles || !draft) return;
    const pasted = pastedFiles(event.clipboardData);

    if (pasted.unreachable) draft.notice = UNREACHABLE_FILES;

    // A screenshot or a file manager's copy brings only files. Text with files (an office copy) pastes as well.
    if (!pasted.text) event.preventDefault();

    if (pasted.files.length > 0) onfiles(pasted.files);
  }

  // Files pasted or dropped elsewhere in the window come here.
  const intake = useFileIntake();

  $effect(() => {
    const take = onfiles;
    const files = draft;
    const root = box;

    if (!intake || !take || !files || !root || !editor || disabled || readonly) return;

    return intake.register({
      root,
      files: (list, how) => {
        onexpand?.(how);
        take(list);
      },
      notice: (text) => (files.notice = text),
      workspace: canMentionFile && fileThreadId ? { threadId: fileThreadId, mention: mentionFile } : undefined,
    });
  });

  let box = $state<HTMLDivElement>();
  let sendWidth = $state<number>();

  // From its observer, after layout: `bind:clientWidth` also reads the width as it mounts, which forces a
  // layout of the whole page in the middle of rendering it (the observer still reports before the first paint).
  const followSendWidth: Attachment<HTMLElement> = (node) => {
    let frame = 0;

    const observer = new ResizeObserver(() => {
      const width = node.clientWidth;

      // When the floating editor unfolds, changing the Send inset can rewrap its toolbar and resize
      // the footer being measured in this same observer pass.
      if (!window.canopyConversation) {
        sendWidth = width;

        return;
      }

      cancelAnimationFrame(frame);

      if (width) frame = requestAnimationFrame(() => (sendWidth = width));
    });

    observer.observe(node);

    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  };

  let editor = $state<EditorControls>();

  async function expand() {
    onexpand?.("pointer");
    await tick();
    editor?.focus();
  }

  const submit = () => box?.closest("form")?.requestSubmit();

  function onkeydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing || keybindings.recording) return;

    if (oncancel && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();

      if (!sending) oncancel();

      return;
    }

    const alternate = keybindings.matches(event, "composer:alternate");

    if (!alternate && !keybindings.matches(event, "composer:send")) return;
    event.preventDefault();

    if (sendBlocker || sending) return;

    if (onqueue && alternate) (primary === "queue" ? (onalternate ?? onqueue) : onqueue)();
    else submit();
  }
</script>

<div class={["@container/composer relative grid grid-cols-1", className]}>
  {#if drafts}<div
      class={["relative h-8", window.canopyConversation && "[&:not(:has([data-drafts-tab]))]:h-0"]}
      data-drafts-slot
    >
      {@render drafts()}
    </div>{/if}
  <div
    data-feed-edge={!answer || undefined}
    class={[
      "group/composer relative isolate rounded-2xl [--composer-send-width:--spacing(9)] sm:[--composer-send-width:--spacing(8)]",
      disabled && (!stopMode || stopDisabled) && "*:opacity-70",
    ]}
    bind:this={box}
    onbeforeinput={() => onexpand?.("typing")}
    onpointerdown={(event) => {
      if (event.target instanceof Element && event.target.closest("[data-keeps-compact]")) return;
      // Keep Send/Stop under the pointer until click; focusing them would start the overlay's resize.
      if (compact && (event.target as Element).closest("button")) {
        event.preventDefault();

        return;
      }

      onexpand?.("pointer");

      if (compact && !(event.target as Element).closest("button")) editor?.focus();
    }}
    data-compact={compact || undefined}
    data-shell-mode={shellMode || undefined}
    style:--composer-send-width={sendWidth === undefined ? undefined : `${sendWidth}px`}
    role="group"
    aria-label={onfiles ? `${label}, drop files to attach` : undefined}
    {ondragover}
    ondragleave={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) dragging = false;
    }}
    {ondrop}
  >
    <div
      aria-hidden="true"
      class={[
        "t-composer-surface pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-full rounded-2xl bg-surface shadow-sm ring-1 dark:shadow-none",
        shellMode
          ? "ring-rose-600 dark:ring-rose-400"
          : dragging
            ? "ring-2 ring-brand-600 dark:ring-brand-500"
            : "ring-zinc-950/10 group-has-focus-visible/composer:ring-accent dark:ring-white/10",
      ]}
    ></div>
    {@render header?.()}
    <ComposerFold open={!compact}>
      {@render elements?.()}
    </ComposerFold>
    <div class={secret ? undefined : "t-composer-editor flex min-w-0 flex-wrap items-start gap-2"}>
      {#if compact && pending.length > 0 && !secret}
        <ComposerPending items={pending} onexpand={expand} />
      {/if}
      {#if secret}
        <label for="{id}-secret" class="sr-only">{label}</label>
        <Input
          id="{id}-secret"
          type="password"
          bare
          bind:value
          {placeholder}
          disabled={disabled || readonly}
          {onkeydown}
          autocomplete="off"
          class="px-4 pt-3.5 pb-4 text-base/6 sm:text-sm/6"
        />
      {:else}
        <MentionEditor
          id="{id}-input"
          {label}
          bind:value
          bind:mentions
          bind:editor
          {quoteKey}
          placeholder={(emptyPrompt && example()) || placeholder}
          {hint}
          disabled={disabled || readonly}
          {autofocus}
          sources={shellMode ? undefined : sources}
          {triggers}
          anchor={box}
          {onkeydown}
          {onpaste}
          {acceptChip}
          singleLine={compact}
          containerClass="min-w-0 flex-1 @max-[32rem]/composer:[&_.t-composer-hint]:text-sm/5"
          suggestionsClass="order-first min-w-0 basis-full"
          class={["text-base/6 sm:text-sm/6", shellMode && "font-mono", disabled && "cursor-not-allowed"]}
        />
      {/if}
    </div>
    <input type="hidden" {name} value={shell && value.trimStart().startsWith("!") ? value.trimEnd() : trimmed.text} />
    {#if trimmed.mentions.length > 0}<input
        type="hidden"
        name="mentions"
        value={JSON.stringify(mentionsToWire(draft ? draft.wire(trimmed.mentions) : trimmed.mentions))}
      />{/if}
    <ComposerFold open={!compact} class="t-composer-tools">
      {#if shell}
        <div class="min-h-5 min-w-0 px-4 text-xs/5">
          <p class="text-rose-700 dark:text-rose-300" role="status">
            {#if shellMode}{shellUnavailable ?? "Runs as a shell command when delivered."}{/if}
          </p>
          {#if animation.current}
            <PromptEffect kind={animation.current} />
          {:else if !shellMode && available && fileThreadId}
            <ComposerAside
              threadId={fileThreadId}
              idleSince={emptyPrompt ? idleSince : undefined}
              onfocus={() => editor?.focus()}
            />
          {/if}
        </div>
      {/if}
      <div
        class={[
          "flex min-h-13 flex-wrap items-center gap-2 p-2.5 pl-3 @max-[24rem]/composer:gap-1",
          !newThread && "pr-[calc(var(--composer-send-width)+--spacing(5))]",
        ]}
      >
        {#if onfiles || sources || ongoal || (answer && draft)}
          <ComposerPlusMenu
            {onfiles}
            {ongoal}
            {triggers}
            roles={sources?.offersRoles ?? false}
            disabled={disabled || readonly}
            ontrigger={sources ? (char) => editor?.insertTrigger(char) : undefined}
          />
        {/if}
        {#if attachmentHint}
          <HintIcon
            label="Attachment information"
            text={attachmentHint}
            warning={Boolean(draft?.notice || shellBlocker)}
          />
        {/if}
        {@render context?.()}
        {@render controls?.()}
        {#if newThread}{@render send()}{/if}
      </div>
    </ComposerFold>
    {#if !newThread}{@render send()}{/if}
    {#snippet send()}
      <div
        class={["t-composer-send flex items-center gap-1", newThread ? "ml-auto" : "absolute right-2.5 bottom-2.5"]}
        {@attach followSendWidth}
      >
        {#if deliveryNotice}<HintIcon label="Message delivery information" text={deliveryNotice} />{/if}
        <ComposerActions
          {sendLabel}
          sendToAgent={newThread && !shellMode}
          {sendBlocker}
          {deliveryBlocker}
          {sending}
          {stopping}
          {stopDisabled}
          {progressHref}
          onstop={stopMode ? onstop : undefined}
          oncontinue={hasContent || shellMode ? undefined : oncontinue}
          save={Boolean(oncancel)}
          queue={queueNext && hasContent}
          split={steerMode && onqueue
            ? {
                primary,
                onsteer: primary === "queue" ? (onalternate ?? submit) : submit,
                onqueue: primary === "queue" ? submit : onqueue,
              }
            : undefined}
          {primaryShortcut}
          {alternateShortcut}
        />
      </div>
    {/snippet}
  </div>
  {#each draft?.attached.filter((file) => file.contextScope) ?? [] as file (file.key)}
    <p role="status" class="px-1 pt-2 text-sm/5 text-zinc-500 sm:text-xs/5 dark:text-zinc-400">
      PR context: {file.contextScope}
    </p>
  {/each}
  {#if meta}
    <ComposerFold open={!compact}>
      <div class="min-w-0 px-1 pt-2 text-sm/5 text-zinc-500 sm:text-xs/5 dark:text-zinc-400">
        {@render meta()}
      </div>
    </ComposerFold>
  {/if}
</div>
{#if draft}<EditorAttachmentPreview {draft} {editor} />{/if}
