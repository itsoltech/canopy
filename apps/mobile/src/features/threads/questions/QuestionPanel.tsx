import type { ComposerModelSelection } from "@canopy/client-state/composer-choices";
import { browserQuestion } from "../../../api/questions";
import { useCallback, useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { InteractionKind, type Item, type ui } from "@canopy/contracts";
import { Button, Sheet } from "../../../ui/components";
import { RequestCountdown } from "../../../ui/RequestCountdown";
import { styles, useColors } from "../../../ui/theme";
import { useSession } from "../../../state/session";
import { useVisibility } from "../../../ui/viewport";
import { useStream } from "../../../state/stream";
import { childRequestUpdates, hasChildRequests, type ChildRequests } from "./child-requests";
import { InteractionCard } from "../InteractionCard";
import { TrayPanel } from "../tray/ComposerTray";
import { TrayHeader, TrayIcon } from "../tray/TrayHeader";
import { QuestionForm } from "./QuestionForm";
import { AnswerComposer, type QuoteFromThread } from "./AnswerComposer";
import { useQuestionDraft } from "./useQuestionDraft";

/** Child requests and approval details stay separate from the parent's timeline. */
function ChildQuestions({ id, onChange }: { id: string; onChange: (id: string, value?: ChildRequests) => void }) {
  const { client } = useSession();
  const showing = useRef(false);
  const visible = useVisibility();
  useStream(
    client && visible
      ? (signal) =>
          childRequestUpdates(client.api.watchThread({ threadId: id, pageSize: 1, requestsOnly: true }, { signal }))
      : null,
    (value) => {
      if (value || showing.current) onChange(id, value);
      showing.current = Boolean(value);
    },
    id,
  );
  useEffect(
    () => () => {
      if (showing.current) onChange(id);
      showing.current = false;
    },
    [id, onChange],
  );

  return null;
}

function questionTitle(interaction: ui.Interaction) {
  if (browserQuestion(interaction)) return "Browser control";

  return interaction.kind === InteractionKind.QUESTION ? "Answer questions" : "Review request";
}

function QuestionEditor({
  interaction,
  visible,
  onClose,
  navigation,
  label,
  draft,
  related,
  onQuoteFromThread,
}: {
  interaction: ui.Interaction;
  visible: boolean;
  onClose: () => void;
  navigation: React.ReactNode;
  label?: string;
  draft: ReturnType<typeof useQuestionDraft>;
  related?: Item;
  onQuoteFromThread: QuoteFromThread;
}) {
  const c = useColors();

  return (
    <Sheet
      title={questionTitle(interaction)}
      visible={visible}
      onClose={onClose}
      footer={
        draft.editor &&
        draft.question &&
        !draft.done && (
          <AnswerComposer
            key={`${interaction.requestId}:${draft.question.id}`}
            interaction={interaction}
            question={draft.question}
            draft={draft}
            onQuoteFromThread={onQuoteFromThread}
          />
        )
      }
    >
      {navigation}
      {label && <Text style={[styles.overlay, { color: c.muted }]}>Subagent: {label}</Text>}
      {interaction.kind === InteractionKind.QUESTION ? (
        <QuestionForm interaction={interaction} draft={draft} onOpenBrowser={onClose} pinned />
      ) : (
        <InteractionCard key={interaction.requestId} interaction={interaction} related={related} />
      )}
      {interaction.asynchronous && !browserQuestion(interaction) && (
        <Button title="Send a message" variant="ghost" size="sm" onPress={onClose} />
      )}
    </Sheet>
  );
}

/**
 * The thread's pending requests, its subagents' included: each subagent's requests come from its own stream, so the
 * returned watchers must stay mounted. Synchronous requests come first.
 */
export function useThreadRequests(interactions: readonly ui.Interaction[], subagents: readonly ui.Thread[]) {
  const [children, setChildren] = useState<Record<string, ChildRequests>>({});
  const [quoteTarget, setQuoteTarget] = useState<{ requestId: string; add: (quote: ui.Quote) => void }>();
  const watching = subagents.filter(hasChildRequests);

  const onChange = useCallback((id: string, value?: ChildRequests) => {
    setChildren((previous) => {
      if (value) return { ...previous, [id]: value };
      const next = { ...previous };
      delete next[id];

      return next;
    });
  }, []);

  const requests = [...interactions, ...watching.flatMap((t) => children[t.id]?.requests ?? [])]
    .filter((q) => q.status === "pending")
    .sort((a, b) => Number(a.asynchronous) - Number(b.asynchronous));

  // Keep the destination until the chooser closes, even if a request expires under native text selection.
  const quotePending = !!quoteTarget && requests.some((q) => q.requestId === quoteTarget.requestId);
  const returnToAnswer = useCallback(() => setQuoteTarget(undefined), []);

  const addToAnswer = useCallback(
    (quote: ui.Quote) => {
      if (quotePending) quoteTarget?.add(quote);
      returnToAnswer();
    },
    [quotePending, quoteTarget, returnToAnswer],
  );

  return {
    requests,
    quoting: Boolean(quoteTarget),
    quotePending,
    addToAnswer: quoteTarget ? addToAnswer : undefined,
    setQuoteTarget,
    returnToAnswer,
    subagents,
    /** Approval details from a subagent's stream. */
    items: (threadId: string) => children[threadId]?.items ?? [],
    watchers: watching.map((thread) => <ChildQuestions key={thread.id} id={thread.id} onChange={onChange} />),
  };
}

export type ThreadRequests = ReturnType<typeof useThreadRequests>;

/**
 * The tray's request row: what waits for you, with the first request's deadline, opening the sheet that answers
 * questions and reviews approvals one request at a time.
 */
export function QuestionPanel({
  threadId,
  modelSelection,
  requests: { requests, subagents, items: childItems, quoting, quotePending, setQuoteTarget, returnToAnswer },
  disabled,
  items = [],
}: {
  threadId: string | undefined;
  modelSelection: ComposerModelSelection;
  requests: ThreadRequests;
  disabled: boolean;
  items?: readonly ui.TimelineItem[];
}) {
  const c = useColors();
  const [selected, setSelected] = useState<string>();
  const active = requests.find((q) => q.requestId === selected) ?? requests[0];

  if ((!active || (quoting && !quotePending)) && selected !== undefined) setSelected(undefined);

  const draft = useQuestionDraft(
    active,
    requests.map((q) => q.requestId),
    { modelSelection: active?.threadId === threadId ? modelSelection : undefined },
  );

  const index = requests.findIndex((q) => q.requestId === active?.requestId);
  const source = subagents.find((thread) => thread.id === active?.threadId);

  if (!active) return null;
  const title = questionTitle(active);

  return (
    <TrayPanel>
      <TrayHeader
        label={`${title}. ${requests.length} pending`}
        opens="sheet"
        disabled={disabled}
        onPress={() => {
          returnToAnswer();
          setSelected(active.requestId);
        }}
      >
        <TrayIcon name="question-mark-circle" color={c.warning} />
        <Text numberOfLines={1} style={[styles.meta, { flex: 1, minWidth: 0, color: c.text }]}>
          {title}
        </Text>
        <RequestCountdown expiresAt={active.expiresAt} pending style={{ minWidth: 0 }} />
        <Text style={[styles.overlayMeta, { color: c.muted, fontVariant: ["tabular-nums"] }]}>
          {requests.length} pending
        </Text>
      </TrayHeader>
      <QuestionEditor
        interaction={active}
        draft={draft}
        related={
          [...items, ...(source ? childItems(source.id) : [])].find((entry) => entry.item?.itemId === active.itemId)
            ?.item
        }
        visible={!disabled && selected !== undefined && !quoting}
        onQuoteFromThread={(add) => setQuoteTarget({ requestId: active.requestId, add })}
        onClose={() => setSelected(undefined)}
        label={source ? source.title || "Untitled thread" : undefined}
        navigation={
          requests.length > 1 && (
            <View style={[styles.row, { flexWrap: "wrap", gap: 16 }]}>
              <Text style={[styles.overlayMeta, { color: c.muted }]}>
                Request {index + 1} of {requests.length}
              </Text>
              <Button
                title="Previous"
                size="sm"
                variant="ghost"
                disabled={index === 0}
                onPress={() => setSelected(requests[index - 1]?.requestId)}
              />
              <Button
                title="Next request"
                size="sm"
                variant="ghost"
                disabled={index + 1 === requests.length}
                onPress={() => setSelected(requests[index + 1]?.requestId)}
              />
            </View>
          )
        }
      />
    </TrayPanel>
  );
}
