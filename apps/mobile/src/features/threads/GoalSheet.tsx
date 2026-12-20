import { supportsNativeGoals } from "@canopy/domain/harnesses";
import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { ConnectError } from "@connectrpc/connect";
import { Provider, type ui } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { Button, Field } from "../../ui/components";
import { Overlay } from "../../ui/Overlay";
import { SheetDragArea } from "../../ui/SheetDragArea";
import { styles, useColors } from "../../ui/theme";
import { isFinishedGoal } from "@canopy/domain/goals";

/** The gateway's limit on an objective. */
const OBJECTIVE_LIMIT = 4000;

export { isFinishedGoal };

/** Goals belong to the Claude and Codex harnesses (docs/goals.md). */
export const takesGoals = (thread: ui.Thread) => thread.runtime !== "gateway" && supportsNativeGoals(thread.provider);

/** The thread menu can set a goal even when there is no tray row to anchor to. */
export function GoalSheet({
  thread,
  goal,
  visible,
  disabled,
  onClose,
}: {
  thread: ui.Thread | undefined;
  goal: ui.Goal | undefined;
  visible: boolean;
  disabled: boolean;
  onClose: () => void;
}) {
  const replacing = goal && !isFinishedGoal(goal.status) ? goal : undefined;
  const c = useColors();

  const how =
    thread?.provider === Provider.CLAUDE
      ? "Claude checks the goal after each turn and keeps working until it is met. Pausing interrupts the running turn."
      : "Codex keeps starting turns on its own until the goal is met, blocked or out of budget.";

  return (
    <Overlay visible={visible} onClose={onClose} label="Goal">
      {thread && visible ? (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 8 }}>
          <SheetDragArea>
            <Text accessibilityRole="header" style={[styles.heading, { color: c.text }]}>
              {replacing ? "Replace the goal" : "Set a goal"}
            </Text>
          </SheetDragArea>
          <Text style={[styles.meta, { color: c.muted }]}>{how}</Text>
          {replacing ? (
            <Text numberOfLines={3} style={[styles.meta, { color: c.muted }]}>
              This replaces the current goal: {replacing.objective}
            </Text>
          ) : null}
          <GoalForm thread={thread} replacing={Boolean(replacing)} disabled={disabled} onDone={onClose} />
        </ScrollView>
      ) : null}
    </Overlay>
  );
}

export function GoalForm({
  thread,
  replacing,
  disabled,
  onDone,
}: {
  thread: ui.Thread;
  replacing: boolean;
  disabled: boolean;
  onDone: () => void;
}) {
  const c = useColors();
  const { client } = useSession();
  const [objective, setObjective] = useState("");
  const [budget, setBudget] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Only Codex takes a token budget; Claude Code's /goal has none.
  const budgeted = thread.provider === Provider.CODEX;
  const tokens = budget.trim() ? Number(budget.trim()) : 0;
  const budgetError = budgeted && (!Number.isSafeInteger(tokens) || tokens < 0);

  async function submit() {
    if (!client || disabled || busy || !objective.trim() || budgetError) return;
    setBusy(true);
    setError("");

    try {
      await client.api.setGoal({
        threadId: thread.id,
        action: "set",
        objective: objective.trim(),
        ...(budgeted && tokens > 0 && { tokenBudget: BigInt(tokens) }),
      });
      onDone();
    } catch (cause) {
      setError(ConnectError.from(cause).rawMessage);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: replacing ? 8 : 12 }}>
      <Field
        label={replacing ? "New goal" : "Goal"}
        hideLabel={replacing}
        multiline
        autoFocus
        maxLength={OBJECTIVE_LIMIT}
        value={objective}
        onChangeText={setObjective}
        placeholder={replacing ? "Describe the new goal" : "All tests in packages/api pass and the build is green"}
        style={{ minHeight: replacing ? 76 : 96, maxHeight: 160, textAlignVertical: "top" }}
      />
      {budgeted ? (
        <View style={{ gap: 4 }}>
          <Field
            label="Token budget (optional)"
            keyboardType="number-pad"
            value={budget}
            onChangeText={setBudget}
            placeholder="No limit"
          />
          {budgetError || !replacing ? (
            <Text
              accessibilityRole={budgetError ? "alert" : undefined}
              style={[styles.meta, { color: budgetError ? c.danger : c.muted }]}
            >
              {budgetError
                ? "Enter a whole number of tokens, or leave it empty for no limit."
                : "Codex stops working on the goal once it has used this many tokens."}
            </Text>
          ) : null}
        </View>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" style={[styles.meta, { color: c.danger }]}>
          {error}
        </Text>
      ) : null}
      <View style={[styles.row, { justifyContent: "flex-end", flexWrap: "wrap" }]}>
        <Button title="Cancel" onPress={onDone} />
        <Button
          variant="primary"
          title={replacing ? "Replace goal" : "Set goal"}
          busy={busy}
          disabled={disabled || !objective.trim() || budgetError}
          onPress={() => void submit()}
        />
      </View>
    </View>
  );
}
