import { TurnFindings } from "../bot-rooms/ThreadFinishFindings";
import { Fragment, useContext, useLayoutEffect, useMemo, useState } from "react";
import { View } from "react-native";
import type { Item, Provider, ui } from "@canopy/contracts";
import { voiceDelegation } from "@canopy/client-state/voice-transcript";
import {
  foldId,
  isCompacting,
  isPublishedReply,
  turnProgress,
  workFoldOpen,
  type WorkFoldChoice,
  type WorkFoldState,
} from "@canopy/domain/work-fold";
import type { WorkGroupChoices } from "@canopy/domain/work-group-choices";
import { isTurnResultNotice, type NoticeState } from "@canopy/domain/turn-notices";
import { ShellMessage } from "../../ui/ShellMessage";
import { useDevicePreferences } from "../../state/preferences";
import type { PolicyReview } from "./FailureNotice";
import { TurnDetails, TurnEnd } from "./TurnEnd";
import { TurnInput } from "./TurnInput";
import { TurnStart } from "./TurnStart";
import { segmentsOf, summarize, timestampMs, turnBody, type BodyRow } from "./turn-plan";
import { WorkFold } from "./WorkFold";
import { QuoteItem } from "../quotes/QuoteAction";
import { turnSpeech, workParts, type SpeechBefore } from "./turn-speech";
import { BodyRowView, SpeechMessage } from "./TimelineBodyRow";
import { WorkRail } from "./WorkRail";
import { TimelineDisclosure } from "./TimelineDisclosure";
import { useWorkThreadTitles } from "./work-thread-titles";
import { ThreadScrollItem, useThreadScrollTarget, ThreadScrollHighlight } from "../../ui/thread-scroll-items";
import { ReplyMessageContext, ReplySuggestions, useTurnReplySuggestions } from "./ReplySuggestions";

/** What a turn looks up beyond its own items: its provider metadata and disclosure choices. */
export interface TurnContext {
  readonly loginCommand: string;
  readonly provider: Provider | undefined;
  /** The thread's instance connects through a proxy: its failures cannot name the user's plan. */
  readonly proxy: boolean;
  readonly locked?: boolean;
  /** Present only on the actively paused turn. */
  readonly policyReview?: PolicyReview;
  /** Per timeline, so virtual cell remounts retain manual choices without persisting them to disk. */
  readonly foldChoices: Map<string, ReadonlyMap<number, WorkFoldChoice>>;
  readonly groupChoices: WorkGroupChoices;
}

/** Published results and outcome notices remain outside collapsed work. */
const isReplyRow = (row: BodyRow) =>
  row.kind === "item" ? isPublishedReply(row.node.item.content) : isTurnResultNotice(row.notice.notice?.code);

const isModelChange = (row: BodyRow) => row.kind === "item" && row.node.item.content.case === "modelChange";
const isFoldBody = (row: BodyRow) => !isReplyRow(row) && !isModelChange(row);

const replyResults = (body: readonly BodyRow[], ended: boolean) =>
  body.filter((row) => isReplyRow(row) && (ended || row.kind === "notice"));

const answerEnd = (body: readonly BodyRow[], at: number | undefined) => {
  const row = at === undefined ? undefined : body[at];

  return row?.kind === "item" ? timestampMs(row.node.completedAt) : undefined;
};

function foldState(
  segment: ReturnType<typeof segmentsOf>[number] | undefined,
  body: readonly BodyRow[],
): WorkFoldState {
  return {
    live: segment?.live ?? false,
    answered: segment?.answered ?? false,
    answerSeq: segment ? body[segment.answerBoundary]?.seq : undefined,
  };
}

/** Restore or reveal only the disclosure hiding this row. Answers and steers are already visible. */
function revealFold(
  plan: ReturnType<typeof segmentsOf>,
  body: readonly BodyRow[],
  choices: ReadonlyMap<number, WorkFoldChoice>,
  target?: string,
) {
  if (!target) return choices;
  const at = body.findIndex((row) => row.key === target);

  const index = plan.findIndex(
    (segment) => at >= segment.start + segment.inputs && at < segment.end && at !== segment.answer,
  );

  if (index < 0) return choices;

  return new Map(choices).set(index, { open: true, state: foldState(plan[index], body) });
}

/**
 * One turn of the thread (web: buildTimeline + foldTurns + FeedRowView): its start and input, then per segment its
 * leading steers, the "Working for …" fold with the work under it, the answer, and how the turn ended.
 * Settings → Threads → Turn activity decides each fold; live taps expire at its answer/end boundary.
 */
export function TimelineTurn({
  turn,
  entries: items,
  notices,
  steers,
  tasks,
  context,
  newDay,
  historical,
}: {
  turn: ui.Turn;
  entries: readonly ui.TimelineItem[];
  notices: readonly (ui.ThreadNotice & NoticeState)[];
  steers: readonly ui.Steer[];
  tasks: ReadonlyMap<string, Item>;
  context: TurnContext;
  newDay: boolean;
  historical: boolean;
}) {
  const { workFold, values } = useDevicePreferences();
  const target = useThreadScrollTarget();
  const { entries, before } = useMemo(() => turnSpeech(items), [items]);
  const threadTitle = useWorkThreadTitles(entries);
  const replies = useTurnReplySuggestions(turn, entries);

  const allBody = useMemo(() => turnBody(turn, entries, notices), [turn, entries, notices]);
  const body = useMemo(() => allBody.filter(isFoldBody), [allBody]);
  const modelChanges = useMemo(() => allBody.filter(isModelChange), [allBody]);
  const ended = turnProgress(turn.status) !== "live";
  const plan = useMemo(() => segmentsOf(turn, body, () => false), [turn, body]);

  const highlight = useContext(ThreadScrollHighlight);
  const [revealed, setRevealed] = useState(highlight);

  const [folds, setFolds] = useState(() => {
    const saved = context.foldChoices.get(turn.id);

    return revealFold(
      plan,
      body,
      saved ?? new Map<number, WorkFoldChoice>(),
      highlight ?? (saved ? undefined : target),
    );
  });

  // Search can also land in a turn that is already mounted. Keep manual toggles after the jump.
  if (revealed !== highlight) {
    setRevealed(highlight);

    if (highlight) setFolds(revealFold(plan, body, folds, highlight));
  }

  useLayoutEffect(() => {
    if (highlight && folds.size) context.foldChoices.set(turn.id, folds);
  }, [highlight, folds, context.foldChoices, turn.id]);

  const open = (index: number) => workFoldOpen(foldState(plan[index], body), workFold, folds.get(index));

  const segments = useMemo(
    () => segmentsOf(turn, body, (index) => workFoldOpen(foldState(plan[index], body), workFold, folds.get(index))),
    [turn, body, plan, workFold, folds],
  );

  const results = useMemo(() => replyResults(allBody, ended), [allBody, ended]);
  const hasInput = Boolean(turn.inputText || turn.messageText || turn.attachments.length || turn.quotes.length);
  const voice = turn.trigger === "provider" && entries.some(({ item }) => voiceDelegation(turn, item));
  const answerText = replies.answerText;

  return (
    <ReplyMessageContext.Provider value={replies.context}>
      <View style={{ gap: 12, paddingBottom: 12 }}>
        <TurnStart turn={turn} newDay={newDay} voice={voice} />
        {modelChanges.map((row) => (
          <BodyRowView key={row.key} row={row} steers={steers} ended={ended} />
        ))}
        {turn.shellCommand !== undefined ? (
          <ShellMessage command={turn.shellCommand} result={turn.shellResult} status={turn.status} error={turn.error} />
        ) : hasInput ? (
          <ThreadScrollItem id="input">
            <TurnInput turn={turn} entries={entries} />
          </ThreadScrollItem>
        ) : null}
        {segments.map((segment, index) => (
          <TurnSegment
            key={foldId(turn.id, index)}
            {...{ turn, body, segments, segment, index, steers, tasks, context, ended, threadTitle, before }}
            isOpen={open(index)}
            expandedTools={values.workToolCalls === "expanded"}
            onToggle={() => {
              const choices = context.foldChoices.get(turn.id) ?? folds;
              const currentState = foldState(plan[index], body);
              const expanded = workFoldOpen(currentState, workFold, choices.get(index));
              const next = new Map(choices).set(index, { open: !expanded, state: currentState });
              context.foldChoices.set(turn.id, next);
              setFolds(next);
            }}
          />
        ))}
        {results.map((row) => (
          <BodyRowView key={row.key} row={row} steers={steers} ended={ended} />
        ))}
        {ended && (
          <TurnFooter
            {...{ turn, context, historical, answerText }}
            itemId={replies.answerItemId}
            answerId={replies.itemId}
            hasReplies={replies.replies.length > 0}
          />
        )}
        {replies.itemId && replies.replies.length > 0 && (
          <ReplySuggestions
            itemId={replies.itemId}
            replies={replies.replies}
            disabled={historical || turn.inherited || Boolean(turn.rewindId)}
          />
        )}
      </View>
    </ReplyMessageContext.Provider>
  );
}

function TurnSegment({
  turn,
  body,
  segments,
  segment,
  index,
  steers,
  tasks,
  context,
  ended,
  threadTitle,
  before,
  isOpen,
  expandedTools,
  onToggle,
}: {
  turn: ui.Turn;
  body: readonly BodyRow[];
  segments: ReturnType<typeof segmentsOf>;
  segment: ReturnType<typeof segmentsOf>[number];
  index: number;
  steers: readonly ui.Steer[];
  tasks: ReadonlyMap<string, Item>;
  context: TurnContext;
  ended: boolean;
  threadTitle: (id: string) => string | undefined;
  before: SpeechBefore;
  isOpen: boolean;
  expandedTools: boolean;
  onToggle: () => void;
}) {
  const id = foldId(turn.id, index);
  const answer = segment.answer >= 0 ? body[segment.answer] : undefined;
  const work = body.slice(segment.start + segment.inputs, segment.end).filter((row) => row !== answer);

  const message = (row: BodyRow) => (
    <Fragment key={row.key}>
      {before.get(row.key)?.map((speech) => (
        <SpeechMessage key={speech.item.itemId} row={speech} />
      ))}
      <BodyRowView row={row} steers={steers} ended={ended} />
    </Fragment>
  );

  const inputs = body.slice(segment.start, segment.start + segment.inputs);

  if (
    segment.live &&
    !answer &&
    !work.length &&
    inputs.some((row) => row.kind === "item" && isCompacting(row.node.item))
  )
    return <View style={{ gap: 12 }}>{inputs.map(message)}</View>;

  const summary = summarize(
    work,
    {
      startMs:
        index === 0
          ? timestampMs(turn.startedAt)
          : segment.inputs
            ? undefined
            : answerEnd(body, segments[index - 1]?.answer),
      endMs: index === segments.length - 1 ? timestampMs(turn.completedAt) : answerEnd(body, segment.answer),
      live: index === segments.length - 1 && segment.live,
    },
    tasks,
    threadTitle,
  );

  return (
    <View style={{ gap: 12 }}>
      {inputs.map(message)}
      <View>
        <ThreadScrollItem id={`work:${id}`}>
          <WorkFold
            summary={summary}
            locked={Boolean(context.locked)}
            starting={turn.status === "queued" && turn.dispatched}
            open={isOpen}
            onToggle={onToggle}
          />
        </ThreadScrollItem>
        {workParts(work, before).map((part) =>
          "item" in part ? (
            <View key={part.item.itemId} style={{ paddingTop: 12 }}>
              <SpeechMessage row={part} />
            </View>
          ) : (
            <TimelineDisclosure key={part[0]?.key} open={isOpen}>
              <WorkRail
                threadTitle={threadTitle}
                work={part}
                steers={steers}
                ended={ended}
                expanded={expandedTools}
                choices={context.groupChoices}
              />
            </TimelineDisclosure>
          ),
        )}
      </View>
      {/* Out of the fold the answer mounts anew, so it fades in where it lands (web: the answer slot). */}
      {answer && message(answer)}
    </View>
  );
}

function TurnFooter({
  turn,
  context,
  historical,
  answerText,
  answerId,
  hasReplies,
  itemId,
}: {
  turn: ui.Turn;
  context: TurnContext;
  historical: boolean;
  answerText: string;
  answerId: string | undefined;
  hasReplies: boolean;
  itemId: string;
}) {
  return (
    <View style={{ gap: 4, marginTop: answerText.trim() && turn.status === "completed" ? -12 : 0 }}>
      <TurnFindings turnId={turn.id} />
      <TurnEnd
        loginCommand={context.loginCommand}
        turn={turn}
        provider={context.provider}
        proxy={context.proxy}
        policyReview={context.policyReview}
        historical={historical}
      />
      <QuoteItem.Provider value={itemId}>
        <TurnDetails
          turn={turn}
          answer={answerText}
          answerId={answerId}
          hasReplies={hasReplies}
          historical={historical}
        />
      </QuoteItem.Provider>
    </View>
  );
}
