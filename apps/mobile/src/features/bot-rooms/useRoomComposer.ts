import { useLayoutEffect, useRef, useState } from "react";
import { roomWorkspaceOptions } from "@canopy/client-state/room-composer";
import { useOverview } from "../../state/overview";
import type { ui } from "@canopy/contracts";
import { useAppearance } from "../../state/appearance";
import { emptyValue } from "../composer/message-value";
import { useUpdateBlocker } from "../updates/useUpdateBlocker";
import { defaultRoomOptions, prepareRoomMessage, reviewRoomOptions, type RoomMessageOptions } from "./room-message";
import { useRoomExcerpt } from "./useRoomExcerpt";
import { useRoomEditor } from "./useRoomEditor";
import { useRoomDelivery } from "./useRoomDelivery";

export interface RoomComposerProps {
  room: ui.BotRoom;
  quote?: ui.BotRoomEntry | undefined;
  answerAvailable: boolean;
  resolveEntry: (id: string) => ui.BotRoomEntry | undefined;
  onClearQuote: () => void;
  onRestoreQuote?: (entry: ui.BotRoomEntry) => void;
  onSent: (view: ui.BotRoomView) => void;
}

export function useRoomComposer({
  room,
  quote,
  answerAvailable,
  resolveEntry,
  onClearQuote,
  onRestoreQuote,
  onSent,
}: RoomComposerProps) {
  const editor = useRoomEditor();
  const [options, setOptions] = useState(() => defaultRoomOptions(room));
  const [opened, setOpened] = useState(false);
  const [incomplete, setIncomplete] = useState(false);
  const [revision, setRevision] = useState(0);
  const [review, setReview] = useState(false);
  const [epoch, setEpoch] = useState(room.epoch);
  const current = quote && resolveEntry(quote.id);
  const quotation = useRoomExcerpt(quote, current, room.epoch);
  const { excerpt } = quotation;
  const draft = { value: editor.value, options, quote, excerpt };
  const { answer, request, ready, issue } = prepareRoomMessage(room, draft, answerAvailable);
  const accessOptions = useRoomAccess(room, request.workspaceId);
  const delivery = useRoomDelivery(room, accessOptions.writable, resolveEntry, onSent);
  const access = delivery.available;
  const choosing = !answer && options.mode === "opinions" && !!editor.trigger;

  const valid =
    access &&
    epoch === room.epoch &&
    !quotation.issue &&
    !review &&
    !accessOptions.issue &&
    !choosing &&
    ready &&
    (answer || !incomplete) &&
    !delivery.busy &&
    !delivery.failed;

  const unsent = Boolean(
    editor.value.text || quote || options.materials.length || incomplete || delivery.busy || delivery.failed,
  );

  useUpdateBlocker(() => unsent);

  function resetOptions() {
    setOptions(defaultRoomOptions(room));
    setIncomplete(false);
    setRevision((n) => n + 1);
    setOpened(false);
  }

  const [focusedQuote, setFocusedQuote] = useState(quote && { id: quote.id, kind: quote.kind });

  if (epoch !== room.epoch) {
    setEpoch(room.epoch);
    setReview(unsent);
    setOptions(reviewRoomOptions(room, options, focusedQuote?.kind === "question_to_owner"));
    setIncomplete(false);
    setOpened(false);
  }

  if (quote?.id !== focusedQuote?.id) {
    setFocusedQuote(quote && { id: quote.id, kind: quote.kind });
    setOpened(false);
  }

  useQuoteFocus(editor, quote?.id);

  function send() {
    if (!valid || !delivery.send(request, draft)) return;
    editor.restore(emptyValue);
    resetOptions();
    onClearQuote();
  }

  function editFailed() {
    const failed = delivery.edit();
    const saved = failed?.draft;

    if (!failed || !saved) return;
    editor.restore(saved.value);
    const sameEpoch = failed.request.expectedEpoch === room.epoch;

    const restored = sameEpoch ? saved.options : reviewRoomOptions(room, saved.options, failed.request.mode === "note");
    setOptions(restored);
    setIncomplete(restored.materials.length > 0);
    setRevision((n) => n + 1);
    setOpened(restored.materials.length > 0);

    if (saved.quote) {
      quotation.restore(saved.quote, saved.excerpt);
      onRestoreQuote?.(saved.quote);
    }

    editor.focusAt.current?.(saved.value.text.length);
  }

  return {
    editor,
    delivery,
    answer,
    options,
    opened,
    setOpened,
    incomplete,
    setIncomplete,
    revision,
    review,
    acknowledge: () => setReview(false),
    excerpt,
    setExcerpt: quotation.setExcerpt,
    refreshExcerpt: quotation.refresh,
    quoteIssue: quotation.issue,
    change: (patch: Partial<RoomMessageOptions>) => setOptions((previous) => ({ ...previous, ...patch })),
    workspaces: accessOptions.workspaces,
    issue: accessOptions.issue || quotation.issue || issue,
    access,
    materialsWritable: accessOptions.writable,
    choosing,
    valid,
    send,
    editFailed,
    recipientBotIds: request.recipientBotIds,
    editableFailure:
      !editor.value.text &&
      !quote &&
      !options.materials.length &&
      !incomplete &&
      (!delivery.failed?.draft.quote || !!onRestoreQuote),
  };
}

function useRoomAccess(room: ui.BotRoom, workspaceId: string | undefined) {
  const { botsEnabled, threadsEnabled, modulesReady } = useAppearance();
  const { projects } = useOverview();
  const workspaces = threadsEnabled ? roomWorkspaceOptions(room, projects) : [];
  const writable = modulesReady && botsEnabled;

  const issue =
    modulesReady && !botsEnabled
      ? "Enable Bots in Settings to post in this group."
      : workspaceId && !workspaces.some((w) => w.value === workspaceId)
        ? "This workspace is unavailable. Change the workspace in message options."
        : "";

  return { workspaces, writable, issue };
}

function useQuoteFocus(editor: ReturnType<typeof useRoomEditor>, id: string | undefined) {
  const focus = editor.focusAt;
  const lastFocused = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (id !== lastFocused.current) {
      lastFocused.current = id;

      if (id) focus.current?.(editor.value.text.length);
    }
  }, [id, focus, editor.value.text.length]);
}
