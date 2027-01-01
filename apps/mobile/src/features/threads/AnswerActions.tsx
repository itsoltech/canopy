import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { useIsFocused } from "expo-router";
import { PermissionMode, type ui } from "@canopy/contracts";
import { supportsThreadPermission } from "@canopy/domain/harnesses";
import { ownerRequest, reusableMessage } from "@canopy/client-state/discovery/reuse-message";
import { skillRequestStart } from "@canopy/client-state/discovery/thread-skill";
import { useAppearance } from "../../state/appearance";
import { Button, Sheet } from "../../ui/components";
import { useSettingsResource } from "../settings/resource";
import { turnReplySource } from "./reply-suggestions";
import type { ThreadState } from "./ThreadScreen";
import { ThreadAdvisor } from "./ThreadAdvisor";
import { DraftSkill, ReviewSkill } from "./AnswerSkill";
import { UseAgain } from "./UseAgain";
import { AnswerFollowUp } from "./AnswerFollowUp";

type Action = "reuse" | "review" | "format" | "advisor";

interface Selection {
  action: Action;
  scope: string;
  threadId: string;
  turnId: string;
  itemId: string;
  message: string;
  answer?: string;
}

interface Timeline {
  state: ThreadState;
  onPreview: () => void;
  onDraft: () => void;
}

const Latest = createContext<Timeline | undefined>(undefined);

function useAvailability(state: ThreadState) {
  const { thread, snapshot, turns, session, worker, replies } = state;
  const { threadsEnabled, botsEnabled } = useAppearance();
  const focused = useIsFocused();
  const scope = session?.deviceId;

  const enabled = !!(
    focused &&
    state.threadVisible &&
    threadsEnabled &&
    scope &&
    !state.blocked &&
    state.stream.connection === "live" &&
    thread &&
    thread.id === state.id &&
    thread.runtime === "worker" &&
    !thread.spawnedByAgent &&
    thread.interactionRoute !== "parent" &&
    thread.import?.mode !== "history" &&
    !state.interactions.length &&
    !snapshot?.secrets.some((s) => s.status === "pending")
  );

  const caps = useSettingsResource(
    "GetClientCapabilities",
    (api, signal) => api.getClientCapabilities({}, { signal }),
    enabled && turns.some((t) => t.status === "completed"),
  );

  const methods = !caps.error && enabled ? caps.data?.methods : undefined;

  const first = snapshot?.historyHasMore
    ? undefined
    : turns.find((t) => !t.inherited && !t.rewindId && !t.withdrawn && !t.shellCommand && t.status === "completed")?.id;

  const steers = snapshot?.steers;
  const active = worker?.online && worker.id === thread?.workerId ? replies.answerId : undefined;
  const threadId = thread?.id;
  const provider = thread?.provider;
  const local = !thread?.nodeId;
  const sandbox = !!thread?.sandboxProfile;
  const switching = !!thread?.pendingProviderSelection;
  const failed = thread?.status === "failed";

  return useMemo(() => {
    if (!methods || !scope || !threadId || provider === undefined) return { first };
    const has = (method: string) => methods.includes(method);
    const skills = has("GetAgentEnvironment") && has("SaveLibrarySkill");
    const workflows = local && has("ListAutomations") && has("SaveAutomation");

    return {
      first,
      access: {
        scope,
        threadId,
        methods,
        active,
        skills,
        workflows,
        steered: new Set(steers?.flatMap((row) => (row.status === "delivered" ? [row.turnId] : []))),
        draftSkill: skills && !switching && !sandbox && supportsThreadPermission(provider, PermissionMode.READ_ONLY),
        allowed: {
          template: true,
          schedule: !failed && has("CreateSchedule") && has("PreviewSchedule"),
          bot: botsEnabled && has("CreateBot") && has("ListModels"),
          automation: workflows && !sandbox && supportsThreadPermission(provider, PermissionMode.ASK),
        },
      },
    };
  }, [first, methods, scope, threadId, provider, active, steers, local, sandbox, switching, failed, botsEnabled]);
}

export type AnswerAccess = NonNullable<ReturnType<typeof useAvailability>["access"]>;

const Actions = createContext<
  (ReturnType<typeof useAvailability> & { open: (selection: Selection) => void }) | undefined
>(undefined);

function selectionSource(state: ThreadState, access: AnswerAccess | undefined, selection: Selection) {
  if (
    !access ||
    access.scope !== selection.scope ||
    access.threadId !== selection.threadId ||
    ((selection.action === "format" || selection.action === "advisor") && access.active !== selection.itemId) ||
    access.steered.has(selection.turnId)
  )
    return;
  const turn = state.turns.find((t) => t.id === selection.turnId && !t.inherited);

  if (!turn || !ownerRequest(turn) || turn.messageText !== selection.message) return;

  const item = turnReplySource(
    turn,
    state.snapshot?.items.filter((row) => row.turnId === turn.id && !row.inherited) ?? [],
  );

  if (item?.itemId !== selection.itemId) return;

  return turn;
}

// One sheet outside the virtualized cells. Resolve its owner message again if a live snapshot changes.
export function ThreadAnswerActions({ children, ...timeline }: Timeline & { children: ReactNode }) {
  const { state } = timeline;
  const [selection, open] = useState<Selection>();
  const availability = useAvailability(state);
  const actions = useMemo(() => ({ ...availability, open }), [availability]);
  const { access } = availability;
  const source = selection && selectionSource(state, access, selection);

  if (selection && !source) open(undefined);

  return (
    <Actions.Provider value={actions}>
      <Latest.Provider value={timeline}>{children}</Latest.Provider>
      {source && selection && access && (
        <ActionSheet state={state} turn={source} access={access} selection={selection} close={() => open(undefined)} />
      )}
    </Actions.Provider>
  );
}

function ActionSheet({
  state,
  turn,
  access,
  selection,
  close,
}: {
  state: ThreadState;
  turn: ui.Turn;
  access: AnswerAccess;
  selection: Selection;
  close: () => void;
}) {
  const active = access.active === selection.itemId;

  const ask =
    active && access.draftSkill
      ? (focus: string) => {
          state.replies.draftSkill(selection.itemId, focus);
          close();
        }
      : undefined;

  switch (selection.action) {
    case "review":
      return access.skills && selection.answer ? <ReviewSkill answer={selection.answer} close={close} /> : null;
    case "format":
      return ask ? <DraftSkill suggestFormat ask={ask} close={close} /> : null;
    case "advisor":
      return active && state.thread ? (
        <Sheet title="Choose an advisor" visible onClose={close}>
          <ThreadAdvisor thread={state.thread} disabled={state.blocked} />
        </Sheet>
      ) : null;
    case "reuse":
      return <UseAgain state={state} access={access} turn={turn} ask={ask} close={close} />;
  }
}

export interface AnswerProps {
  turn: ui.Turn;
  answer: string;
  answerId: string | undefined;
  hasReplies: boolean;
  historical: boolean;
}

export function useAnswerActions({ turn, answer, answerId, historical, hasReplies }: AnswerProps) {
  const context = useContext(Actions);
  const access = context?.access;
  const prompt = useMemo(() => answerId && reusableMessage(turn), [answerId, turn]);

  const first =
    !turn.inherited &&
    !turn.rewindId &&
    !turn.shellCommand &&
    turn.status === "completed" &&
    (turn.ordinal === 1 || context?.first === turn.id);

  if (!context || !access || !answerId || !answer.trim() || !ownerRequest(turn) || access.steered.has(turn.id))
    return { first };

  function open(action: Action) {
    if (!access || !context || !answerId) return;
    context.open({
      action,
      scope: access.scope,
      threadId: access.threadId,
      turnId: turn.id,
      itemId: answerId,
      message: turn.messageText,
      answer: action === "review" ? answer : undefined,
    });
  }

  const review = turn.messageText.startsWith(skillRequestStart);
  const latest = !historical && access.active === answerId;
  const reuse = !!(prompt || (latest && access.draftSkill));
  const title = review ? (access.skills ? "Review skill" : undefined) : reuse ? "Use again" : undefined;

  return {
    first,
    button: title && (
      <Button
        title={title}
        size="sm"
        reserveTouchTarget
        variant="ghost"
        onPress={() => open(review ? "review" : "reuse")}
      />
    ),
    next: latest && !review && (
      <LatestAction access={access} turn={turn} answer={answer} hasReplies={hasReplies} reuse={reuse} open={open} />
    ),
  };
}

function LatestAction(props: {
  access: AnswerAccess;
  turn: ui.Turn;
  answer: string;
  hasReplies: boolean;
  reuse: boolean;
  open: (action: Action) => void;
}) {
  const timeline = useContext(Latest);
  const { tipsEnabled } = useAppearance();

  // Unmount only the automatic actions so pending repeat observations are cancelled.
  if (!tipsEnabled || !timeline?.state.thread || !timeline.state.worker || !timeline.state.snapshot) return null;

  return (
    <AnswerFollowUp
      {...timeline}
      {...props}
      thread={timeline.state.thread}
      worker={timeline.state.worker}
      snapshot={timeline.state.snapshot}
    />
  );
}
