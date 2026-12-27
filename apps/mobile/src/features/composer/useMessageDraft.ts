import { useRef, useState } from "react";
import { create } from "@bufbuild/protobuf";
import { MentionKind, MentionSchema, type ui } from "@canopy/contracts";
import type { ComposerTriggerChar } from "@canopy/domain/mentions";
import { useAttachmentDraft } from "../attachments/useAttachmentDraft";
import type { ComposerBadges } from "../threads/ComposerBox";
import type { BadgeTone } from "./MessageText";
import { activeTrigger } from "./mention-trigger";
import { useUpdateBlocker } from "../updates/useUpdateBlocker";
import { rangesOf } from "@canopy/client-state/message-ranges";
import {
  editText,
  emptyValue,
  insertMention,
  insertTrigger,
  isAttachment,
  trimValue,
  withoutMention,
  type MessageValue,
  insertCitation,
  changeCitation,
  leadingCitations,
} from "./message-value";
import type { DraftFile } from "../attachments/useAttachmentDraft";
import { CitationHistory } from "./citation-history";
import type { MobileComposerState } from "../drafts/store";
import { snapshotDraft, type MessageSnapshot } from "./draft-snapshot";

/**
 * The next message: its text, the mentions placed in it and its files. A picked file's badge goes in at the caret,
 * as on the web; removing the badge removes the file and removing the file removes its badge. While composing, a
 * badge names the file's draft key; `outgoing` swaps in the stored attachment's id.
 */
export function useMessageDraft(
  options: {
    value?: { current: MessageValue };
    files?: { current: DraftFile[] };
    onChange?: () => void;
    botId?: string;
    keepAlive?: boolean;
    filesLocked?: () => boolean;
    persistent?: MobileComposerState;
  } = {},
) {
  const [localValue, setValue] = useState<MessageValue>(emptyValue);
  const [referenceInvocation, setReferenceInvocation] = useState(0);
  // Read at once by picks that land in one tick (several photos at a time).
  const local = useRef<MessageValue>(emptyValue);
  const current = options.value ?? local;
  const value = options.value ? current.current : localValue;
  const composerSelection = useComposerSelection(current);
  const { trigger: detectedTrigger, syncTrigger, selection } = composerSelection;

  useUpdateBlocker(() => current.current.text.length > 0);
  const history = useRef(new CitationHistory());

  const apply = (next: MessageValue) => {
    if (options.persistent?.locked) return;
    history.current.remember(next);
    current.current = next;
    syncTrigger(next);

    if (!options.value) setValue(next);
    options.onChange?.();
  };

  const files = useAttachmentDraft(
    (file, appendText) => {
      const value = current.current;
      const text = appendText === undefined ? value.text : `${value.text}${value.text ? "\n\n" : ""}${appendText}\n`;
      const at = appendText === undefined ? leadingCitations(text, value.quotes).offset : text.length;

      const range =
        appendText === undefined && selection.current.start >= at ? selection.current : { start: at, end: at };

      const placed = insertMention({ ...value, text }, range, {
        kind: MentionKind.ATTACHMENT,
        name: file.key,
        label: file.name,
      });

      selection.current = { start: placed.caret, end: placed.caret };
      apply(placed.value);

      if (appendText !== undefined) composerSelection.setCaret(placed.caret);
    },
    {
      current: options.files,
      keepAlive: Boolean(options.botId) || options.keepAlive,
      botId: options.botId,
      onChange: options.onChange,
      locked: () => Boolean(options.persistent?.locked || options.filesLocked?.()),
    },
  );

  const badges = draftBadges(value, files.files, composerSelection, current, apply);

  const trigger = detectedTrigger;

  const actions = buildDraftActions({
    options,
    current,
    files,
    history,
    composerSelection,
    trigger,
    apply,
    setReferenceInvocation,
  });

  return {
    persistent: options.persistent,
    value,
    files,
    badges: { ...badges, onBlur: () => options.persistent?.flush?.() },
    /** The mention trigger the caret is in ("/rev", "@src/ap"). */
    trigger: trigger?.char === "#" ? { ...trigger, invocation: referenceInvocation } : trigger,
    ...actions,
  };
}

export type MessageDraft = ReturnType<typeof useMessageDraft>;

function buildDraftActions({
  options,
  current,
  files,
  history,
  composerSelection,
  trigger,
  apply,
  setReferenceInvocation,
}: {
  options: { files?: { current: DraftFile[] }; persistent?: MobileComposerState };
  current: { current: MessageValue };
  files: ReturnType<typeof useAttachmentDraft>;
  history: { current: CitationHistory };
  composerSelection: ReturnType<typeof useComposerSelection>;
  trigger: ReturnType<typeof mentionTrigger>;
  apply: (next: MessageValue) => void;
  setReferenceInvocation: React.Dispatch<React.SetStateAction<number>>;
}) {
  const { caret, setCaret, selection, hasSelection, focusAt } = composerSelection;

  function moveCaret(at: number) {
    selection.current = { start: at, end: at };
    setCaret(at);
    focusAt.current?.(at);
  }

  function startTrigger(char: ComposerTriggerChar) {
    if (options.persistent?.locked) return;

    if (char === "#") setReferenceInvocation((id) => id + 1);

    if (trigger?.char === char && caret.current !== undefined) {
      focusAt.current?.(caret.current);

      return;
    }

    const at = hasSelection.current ? selection.current.end : current.current.text.length;
    const placed = insertTrigger(current.current, at, char);
    apply(placed.value);
    moveCaret(placed.caret);
  }

  return {
    snapshot: () => snapshotDraft(current.current, options.files?.current ?? files.files, options.persistent?.choices),
    restore(next: MessageSnapshot) {
      if (options.persistent?.locked) throw new Error("Retry the pending message before restoring a draft.");
      const restored = snapshotDraft(next.value, next.files, next.choices);
      files.replace(restored.files);
      options.persistent?.renewMessage(restored.choices);
      history.current.clear();
      selection.current = { start: restored.value.text.length, end: restored.value.text.length };
      hasSelection.current = false;
      setCaret(undefined);
      apply(restored.value);
      focusAt.current?.(restored.value.text.length);
    },
    addQuote(quote: ui.Quote) {
      const value = current.current;
      const { offset } = leadingCitations(value.text, value.quotes);
      const placed = insertCitation(value, { start: offset, end: offset }, quote);
      const caret = hasSelection.current ? Math.max(offset, selection.current.start) : value.text.length;
      apply(placed.value);
      moveCaret(caret + placed.value.text.length - value.text.length);
    },
    findReference: () => startTrigger("#"),
    startTrigger,
    startShell() {
      const value = current.current;

      if (
        options.persistent?.locked ||
        value.text.trim() ||
        value.mentions.length ||
        value.quotes?.length ||
        files.files.length
      )
        return;

      apply({ ...value, text: "!" });
      moveCaret(1);
    },
    /** Replaces the trigger and its query with the picked mention's badge. */
    pickMention(mention: Parameters<typeof insertMention>[2]) {
      if (!trigger || caret.current === undefined) return;

      const placed = insertMention(
        current.current,
        { start: caret.current - trigger.length, end: caret.current },
        mention,
      );

      selection.current = { start: placed.caret, end: placed.caret };
      setCaret(placed.caret);
      apply(placed.value);

      if (trigger.char === "#") focusAt.current?.(placed.caret);
    },
    setText(next: string) {
      // Native edits can arrive in a batch before the next render. Compare against the live draft.
      const typed = next.length === current.current.text.length + 1;
      history.current.remember(current.current);
      const edited = editText(current.current, next);

      apply(history.current.restore(edited.value));

      for (const m of edited.removed) if (isAttachment(m)) files.remove(m.name);

      return typed ? edited.caret : undefined;
    },
    appendText(text: string) {
      apply({ ...current.current, text: `${current.current.text}${current.current.text ? "\n\n" : ""}${text}` });
    },
    /** Removes a file and its badge. */
    remove(key: string) {
      files.remove(key);
      apply(withoutMention(current.current, key));
    },
    clear() {
      files.clear();
      selection.current = { start: 0, end: 0 };
      hasSelection.current = false;
      history.current.clear();
      setCaret(undefined);
      apply(emptyValue);
      options.persistent?.clear();
    },
    /** What the gateway gets: trimmed text, mentions with stored attachment ids, the files' ids. */
    outgoing: () => outgoingMessage(trimValue(current.current), files.files),
  };
}

function draftBadges(
  value: MessageValue,
  files: readonly DraftFile[],
  { focusAt, hasSelection, selection, setCaret }: ReturnType<typeof useComposerSelection>,
  current: { current: MessageValue },
  apply: (next: MessageValue) => void,
): ComposerBadges {
  const status = attachmentTones(files);

  function updateQuote(index: number, quote?: ui.Quote) {
    const before = current.current;
    const placed = changeCitation(before, index, quote);

    if (!placed) return;
    const previous = leadingCitations(before.text, before.quotes);
    const old = before.quotes?.[index];

    const caret =
      old && previous.previews.includes(old)
        ? Math.max(previous.offset, selection.current.start) + placed.value.text.length - before.text.length
        : placed.caret;

    selection.current = { start: caret, end: caret };
    apply(placed.value);
    setCaret(caret);
    focusAt.current?.(caret);
  }

  return {
    mentions: value.mentions,
    quotes: value.quotes ?? [],
    focusAt,
    onSelect: (next) => {
      hasSelection.current = true;
      selection.current = next;
      setCaret(next.start === next.end ? next.start : undefined);
    },
    tone: (m) => (isAttachment(m) ? status.get(m.name) : undefined),
    editQuote: updateQuote,
    removeQuote: (index) => updateQuote(index),
  };
}

function sameTrigger(a: ReturnType<typeof mentionTrigger>, b: ReturnType<typeof mentionTrigger>): boolean {
  if (a === b) return true;

  if (!a || !b) return false;

  return a.char === b.char && a.query === b.query && a.length === b.length;
}

function useComposerSelection(current: { current: MessageValue }) {
  // Keep caret in a ref and only update React state when the active mention trigger changes.
  const caret = useRef<number | undefined>(undefined);
  const [trigger, setTrigger] = useState<ReturnType<typeof mentionTrigger>>();
  const selection = useRef({ start: 0, end: 0 });
  const hasSelection = useRef(false);
  const focusAt = useRef<((caret: number) => void) | undefined>(undefined);

  const syncTrigger = (value: MessageValue, nextCaret = caret.current) => {
    const next = mentionTrigger(value, nextCaret);
    setTrigger((previous) => (sameTrigger(previous, next) ? previous : next));
  };

  const setCaret = (nextCaret: number | undefined) => {
    caret.current = nextCaret;
    syncTrigger(current.current, nextCaret);
  };

  return { caret, setCaret, trigger, syncTrigger, selection, hasSelection, focusAt };
}

function attachmentTones(files: readonly DraftFile[]) {
  return new Map<string, BadgeTone>(
    files.map((f) => [f.key, f.error ? "failed" : f.attachment ? undefined : "uploading"]),
  );
}

function mentionTrigger(value: MessageValue, caret: number | undefined) {
  if (caret === undefined) return undefined;
  const trigger = activeTrigger(value.text.slice(0, caret));

  if (!trigger || rangesOf(value).some((m) => m.start < caret && m.end > caret - trigger.length)) return undefined;

  return trigger;
}

/** Bind the editor's local file keys to the uploaded ids without changing any text ranges. */
export function outgoingMessage(value: MessageValue, files: readonly DraftFile[]) {
  const stored = new Map(files.flatMap((f) => (f.attachment ? [[f.key, f.attachment.id] as const] : [])));

  const mentions = value.mentions.flatMap((m) => {
    if (!isAttachment(m)) return [m];
    const id = stored.get(m.name);

    return id ? [create(MentionSchema, { ...m, name: id })] : [];
  });

  return { text: value.text, mentions, quotes: [...(value.quotes ?? [])], attachmentIds: [...stored.values()] };
}
