import { View } from "react-native";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import { AgentTool, ItemStatus, PermissionMode, type ui } from "@canopy/contracts";
import { isPreviewReady } from "@canopy/domain/release/agent-tools";
import { previewWork } from "@canopy/domain/agent-tool-settings";
import { tryOwnMaterial } from "@canopy/client-state/discovery/example-input";
import { followUpKind, slackSummaryRequest } from "@canopy/client-state/discovery/follow-up";
import { reusableMessage } from "@canopy/client-state/discovery/reuse-message";
import { taskConnectorGranted } from "@canopy/client-state/discovery/task-access";
import { weekdays, type PlanTiming } from "@canopy/client-state/discovery/schedule-plan";
import { Button } from "../../ui/components";
import { styles } from "../../ui/theme";
import { useDiscovery } from "../explore/actions";
import { DiscoveryHint } from "../explore/DiscoveryHint";
import { TipMenu } from "../explore/TipMenu";
import { advisorChoice, advisorSections } from "../advisor/advisor";
import { useSettingsResource } from "../settings/resource";
import { useBrowserPaused } from "../preview/browser-lock";
import { useRepeatSchedule } from "./useRepeatSchedule";
import { useFollowUpVisibility } from "./follow-up-visibility";
import type { AnswerAccess } from "./AnswerActions";
import type { ThreadState } from "./ThreadScreen";

interface Props {
  access: AnswerAccess;
  state: ThreadState;
  turn: ui.Turn;
  answer: string;
  thread: ui.Thread;
  snapshot: ui.ThreadSnapshot;
  worker: ui.Worker;
  hasReplies: boolean;
  reuse: boolean;
  onPreview: () => void;
  onDraft: () => void;
  open: (action: "format" | "advisor") => void;
}

function usedTool({ snapshot, turn }: Props, tool: string) {
  return snapshot.items.some(({ turnId, item, inherited }) => {
    if (inherited || turnId !== turn.id) return false;
    const content = item?.content;

    return (
      (content?.case === "agentBusCall" && content.value.toolName === tool) ||
      (content?.case === "toolCall" && content.value.name === tool)
    );
  });
}

function scheduled({ snapshot, turn }: Props) {
  return snapshot.schedules.some(
    (task) =>
      task.prompt.trim() === turn.messageText.trim() ||
      (task.kind === "recurring" &&
        task.createdAt &&
        turn.completedAt &&
        timestampMs(task.createdAt) >= timestampMs(turn.completedAt)),
  );
}

function canPreview({ worker, snapshot, turn }: Props) {
  const browser = worker.agentTools.find((row) => row.tool?.tool === AgentTool.BROWSER);

  return (
    browser?.enabled &&
    !browser.blockedReason &&
    isPreviewReady(browser.tool) &&
    snapshot.items.some(
      ({ turnId, item, inherited }) =>
        !inherited &&
        turnId === turn.id &&
        item?.status === ItemStatus.COMPLETED &&
        item.content.case === "toolCall" &&
        !item.content.value.isError &&
        previewWork(item, AgentTool.BROWSER) === "visual",
    )
  );
}

function draftMessage({ state, onDraft }: Props, text: string) {
  const { draft, composerBridge } = state;
  const message = composerBridge.current?.message;
  const { text: current, mentions, quotes } = draft.value.current;

  if (
    !message ||
    message.persistent !== draft ||
    draft.locked ||
    draft.local.closed ||
    draft.reconciling ||
    current ||
    mentions.length ||
    quotes?.length ||
    draft.files.current.length
  )
    return;
  message.setText(text);
  onDraft();
}

function useOffer(props: Props) {
  const { thread, state, turn, access, snapshot, answer, hasReplies } = props;
  const project = state.projects.find((p) => p.id === thread.projectId && !p.archivedAt);
  const projectId = project?.kind === "project" ? project.id : undefined;
  const direct = hasReplies ? undefined : followUpKind(turn, answer);
  const canSchedule = access.allowed.schedule && !scheduled(props) && !usedTool(props, "schedule_recurring");

  const { pattern, duplicate } = useRepeatSchedule({
    scope: access.scope,
    thread,
    turn,
    answer,
    hasReplies,
    eligible: !!projectId && canSchedule && !snapshot.secrets.length && access.methods.includes("ListSchedules"),
  });

  const observed = (direct === "weekly" || direct === "daily") && direct !== pattern?.frequency ? undefined : pattern;
  const kind = observed?.frequency ?? direct;
  const discovery = useDiscovery();
  const paused = useBrowserPaused(thread.id);
  const example = kind === "example" ? tryOwnMaterial(turn.messageText.trim()) : undefined;
  const { hidden, dismiss } = useFollowUpVisibility(access.scope, Boolean(kind));
  const slack = (kind === "daily" || kind === "weekly") && slackSummaryRequest(turn.messageText);
  const canCheck = !thread.nodeId && access.methods.includes("ListConnectors");

  const accounts = useSettingsResource(
    "ListConnectors",
    (api, signal) => api.listConnectors({}, { signal }),
    slack && canCheck && canSchedule,
  );

  if (!kind || hasReplies) return;
  const id = example ? "example:" + example.id : kind;

  if (hidden(id) || (direct && direct !== kind && hidden(direct))) return;
  const action = (label: string, run: () => void) => ({ label, run, dismiss: () => dismiss(id) });

  switch (kind) {
    case "example":
      if (example) return action(example.label, () => discovery.explore(example.id, projectId, true));

      return;
    case "invoices":
      return action("Check unpaid invoices", () => discovery.explore("invoices", projectId));
    case "daily":
    case "weekly": {
      const prompt = reusableMessage(turn);

      if (!canSchedule || !prompt || duplicate) return;

      if (
        slack &&
        (!canCheck ||
          !project ||
          accounts.loading ||
          accounts.error ||
          !accounts.data?.accounts.some(
            (account) => account.connectorType === "slack" && taskConnectorGranted(account, project),
          ))
      )
        return;

      const label =
        kind === "daily"
          ? "Repeat daily"
          : observed
            ? `Repeat every ${weekdays[observed.observedWeekday]}`
            : "Repeat weekly";

      const timing: PlanTiming =
        kind === "weekly"
          ? { frequency: kind, time: "09:00", weekday: String(observed?.observedWeekday ?? 1) }
          : { frequency: kind, time: "09:00" };

      return action(label, () =>
        discovery.schedule({ prompt, threadId: thread.id, timing, runs: kind === "weekly" ? 4 : 5 }),
      );
    }

    case "skill":
      if (access.draftSkill) return action("Reuse this format", () => props.open("format"));

      return;
    case "preview":
      if (!paused && canPreview(props)) return action("Preview changes", props.onPreview);

      return;
    case "checks":
      if (projectId && access.workflows)
        return action("Investigate future failures", () => discovery.workflow({ template: "checks" }));

      return;
  }

  return composerAction(props, kind, projectId, action);
}

function composerAction(
  props: Props,
  kind: "memory" | "advisor",
  projectId: string | undefined,
  action: (label: string, run: () => void) => { label: string; run: () => void; dismiss: () => void },
) {
  const { thread, state, turn, access, snapshot } = props;

  if (
    state.hasDraft ||
    state.settings.unavailable ||
    state.settings.target ||
    thread.agentRole ||
    thread.sandboxProfile
  )
    return;

  if (kind === "memory") {
    const mode = state.settings.permissionMode;

    if (
      !projectId ||
      !mode ||
      mode === PermissionMode.READ_ONLY ||
      !access.methods.includes("ListMemoryNotes") ||
      usedTool(props, "memory_save")
    )
      return;

    return action("Draft memory note", () =>
      draftMessage(props, `Save this preference in project memory. ${turn.messageText.trim()}`),
    );
  }

  if (
    usedTool(props, "ask_advisor") ||
    snapshot.items.some((item) => item.turnId === turn.id && item.item?.content.case === "advisorConsultation")
  )
    return;
  const options = advisorSections(state.settings.sections);

  if (!options.length || !access.methods.includes("UpdateThread")) return;

  if (!advisorChoice(thread.advisor, options)) return action("Choose an advisor", () => props.open("advisor"));

  return action("Ask the advisor", () =>
    draftMessage(
      props,
      "Ask the advisor for a second opinion on the code from your last review. Compare the findings without changing files.",
    ),
  );
}

export function AnswerFollowUp(props: Props) {
  const offer = useOffer(props);

  const text = offer
    ? `Choose “${offer.label}” to continue, or write a follow-up below.`
    : props.hasReplies
      ? "Choose a suggested reply to send it, or write your own message."
      : props.reuse
        ? "Choose Use again to save instructions for another task."
        : "Copy the answer or write a follow-up below.";

  return (
    <>
      {offer && (
        <View accessibilityLabel="Suggested next step" style={[styles.row, { gap: 4 }]}>
          <View style={{ flexShrink: 1, minWidth: 0 }}>
            <Button size="sm" reserveTouchTarget multiline title={offer.label} onPress={offer.run} />
          </View>
          <View style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}>
            <TipMenu onhide={offer.dismiss} />
          </View>
        </View>
      )}
      <DiscoveryHint stage={3} text={text} hasTipMenu={!!offer} />
    </>
  );
}
