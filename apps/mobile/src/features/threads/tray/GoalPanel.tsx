import { useContext, useState } from "react";
import { Text, useWindowDimensions, View } from "react-native";
import { ConnectError } from "@connectrpc/connect";
import type { ui } from "@canopy/contracts";
import { formatElapsed, goalHeading, goalNotes } from "@canopy/client-state/goal-display";
import { goalActions } from "@canopy/domain/goals";
import { useSession } from "../../../state/session";
import { Button, IconButton } from "../../../ui/components";
import { PickerPopover, usePickerAnchor } from "../../../ui/PickerPopover";
import { styles, useColors } from "../../../ui/theme";
import { toast } from "../../../ui/Toast";
import { ComposerLayoutMotion } from "../../composer/ComposerCoverage";
import { GoalForm } from "../GoalSheet";
import { GoalDescription, GoalHeading, GoalNotices } from "../GoalSummary";
import { TrayPanel } from "./ComposerTray";
import { TRAY_ROW, TrayHeader } from "./TrayHeader";

const actionSize = { width: TRAY_ROW, height: TRAY_ROW };

type Panel = "details" | "confirm" | "replace";

type Action = "pause" | "resume" | "clear";

function useGoalPanel(goal: ui.Goal, disabled: boolean) {
  const { client } = useSession();
  const [selection, setSelection] = useState<{ id: string; panel: Panel }>();
  const [busy, setBusy] = useState<Action>();
  const [error, setError] = useState("");
  const actions = goalActions(goal.status);

  // Close the picker on replacement without unmounting it before it can return focus to the draft.
  const panel =
    selection?.id === goal.id && (actions.clear || selection.panel === "details") ? selection.panel : undefined;

  function change(next?: Panel) {
    setSelection(next ? { id: goal.id, panel: next } : undefined);
    setError("");
  }

  async function act(action: Action) {
    if (!client || disabled || busy) return;
    setBusy(action);
    setError("");

    try {
      await client.api.setGoal({ threadId: goal.threadId, action });

      if (action === "clear") change();
    } catch (cause) {
      const message = ConnectError.from(cause).rawMessage;

      if (panel) setError(message);
      else toast(message);
    } finally {
      setBusy(undefined);
    }
  }

  return { panel, actions, busy, error, change, act };
}

/** Like TasksPanel, the goal stays in the composer's native window, even while confirming a change. */
export function GoalPanel({
  goal,
  thread,
  disabled,
  onDismiss,
}: {
  goal: ui.Goal;
  thread: ui.Thread;
  disabled: boolean;
  onDismiss: () => void;
}) {
  const anchor = usePickerAnchor();
  const compact = useContext(ComposerLayoutMotion)?.panelsHidden;
  const { panel, actions, busy, error, change, act } = useGoalPanel(goal, disabled);
  const { fontScale, width: windowWidth } = useWindowDimensions();
  const [width, setWidth] = useState(windowWidth);
  const room = width / Math.max(1, fontScale);
  const heading = goalHeading(goal);
  const preview = room >= 480;
  const elapsed = goal.timeUsedSeconds > 0n ? formatElapsed(goal.timeUsedSeconds) : undefined;
  const replacing = panel === "replace";
  const toggle = actions.pause ? "pause" : "resume";

  return (
    <TrayPanel>
      <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
        <TrayHeader
          label={`${heading.label}${elapsed ? `, ${elapsed}` : ""}. ${goal.objective}`}
          triggerRef={anchor}
          expanded={Boolean(panel)}
          disabled={Boolean(busy)}
          onPress={() => change("details")}
          trailing={
            actions.clear ? (
              <>
                <IconButton
                  icon={actions.pause ? "pause" : "play"}
                  label={actions.pause ? "Pause the goal" : "Resume the goal"}
                  size="sm"
                  style={actionSize}
                  busy={busy === "pause" || busy === "resume"}
                  disabled={disabled || busy === "clear"}
                  onPress={() => void act(toggle)}
                />
                {room >= 320 ? (
                  <IconButton
                    icon="x-mark"
                    label="Clear the goal"
                    size="sm"
                    style={actionSize}
                    disabled={disabled || Boolean(busy)}
                    onPress={() => change("confirm")}
                  />
                ) : null}
              </>
            ) : (
              <IconButton icon="x-mark" label="Dismiss goal" size="sm" style={actionSize} onPress={onDismiss} />
            )
          }
        >
          <GoalHeading
            heading={heading}
            preview={preview ? goal.objective : undefined}
            elapsed={preview ? undefined : elapsed}
          />
        </TrayHeader>
        {!compact && <GoalNotices notes={goalNotes(goal)} compact />}
      </View>
      <PickerPopover
        anchor={anchor}
        visible={Boolean(panel)}
        onClose={() => change()}
        title={replacing ? "Replace goal" : "Goal"}
        titleField={
          !replacing && (
            <View style={[styles.row, { paddingLeft: 16, paddingRight: 8 }]}>
              <GoalHeading heading={heading} elapsed={elapsed} header />
            </View>
          )
        }
        footer={
          actions.clear && panel && !replacing ? (
            <GoalFooter
              confirming={panel === "confirm"}
              toggle={toggle}
              busy={busy}
              disabled={disabled}
              error={error}
              onChange={change}
              onAction={(action) => void act(action)}
            />
          ) : null
        }
      >
        {replacing ? (
          <View style={{ paddingHorizontal: 8, paddingBottom: 8 }}>
            <GoalForm thread={thread} replacing disabled={disabled} onDone={() => change()} />
          </View>
        ) : (
          <GoalDescription goal={goal} provider={thread.provider} />
        )}
      </PickerPopover>
    </TrayPanel>
  );
}

function GoalFooter({
  confirming,
  toggle,
  busy,
  disabled,
  error,
  onChange,
  onAction,
}: {
  confirming: boolean;
  toggle: "pause" | "resume";
  busy: Action | undefined;
  disabled: boolean;
  error: string;
  onChange: (panel: Panel) => void;
  onAction: (action: Action) => void;
}) {
  const c = useColors();
  const locked = disabled || Boolean(busy);

  return (
    <View style={{ paddingHorizontal: 12, gap: 4 }}>
      {error ? (
        <Text accessibilityRole="alert" style={[styles.overlayMeta, { color: c.danger }]}>
          {error}
        </Text>
      ) : null}
      <View style={[styles.row, { justifyContent: "flex-end", flexWrap: "wrap", rowGap: 0 }]}>
        {confirming ? (
          <>
            <Button
              size="sm"
              reserveTouchTarget
              title="Keep"
              disabled={Boolean(busy)}
              onPress={() => onChange("details")}
            />
            <Button
              size="sm"
              reserveTouchTarget
              title="Clear goal"
              variant="danger"
              disabled={disabled}
              busy={busy === "clear"}
              onPress={() => onAction("clear")}
            />
          </>
        ) : (
          <>
            <Button
              size="sm"
              reserveTouchTarget
              title="Clear…"
              label="Clear goal"
              disabled={locked}
              onPress={() => onChange("confirm")}
            />
            <Button
              size="sm"
              reserveTouchTarget
              title={toggle === "pause" ? "Pause" : "Resume"}
              busy={busy === toggle}
              disabled={disabled}
              onPress={() => onAction(toggle)}
            />
            <Button
              size="sm"
              reserveTouchTarget
              variant="primary"
              title="Replace…"
              label="Replace goal"
              disabled={locked}
              onPress={() => onChange("replace")}
            />
          </>
        )}
      </View>
    </View>
  );
}
