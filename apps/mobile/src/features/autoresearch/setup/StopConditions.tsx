import { researchTextLimit } from "@canopy/domain/autoresearch";
import { useSyncExternalStore } from "react";
import { Platform, Text, View } from "react-native";
import { AutoGrowingField } from "../../../ui/AutoGrowingField";
import { Checkbox } from "../../../ui/Checkbox";
import { Alert, Notice } from "../../../ui/components";
import { Expand } from "../../../ui/MotionViews";
import { useColors, useTypography, weightedFont } from "../../../ui/theme";
import { Pair, RunInput, SetupGroup, type Controls } from "./RunField";
import type { RunDraft } from "./config";
import type { ResearchDraft } from "./drafts";

export const limitFields: (keyof RunDraft)[] = ["rounds", "maxMinutes", "budgetUsd", "target", "patience"];

function summary(draft: RunDraft) {
  const rounds = draft.unlimited
    ? "No round limit"
    : draft.rounds === "1"
      ? "1 round"
      : draft.rounds
        ? draft.rounds + " rounds"
        : "Choose a round limit";

  return [
    rounds,
    draft.maxMinutes && draft.maxMinutes + " min",
    draft.budgetUsd ? draft.budgetUsd + " USD" : "No budget limit",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function PlanningOptions({ session, ...controls }: Controls & { session: ResearchDraft }) {
  const { draft, busy } = controls;
  const { message } = useSyncExternalStore(session.subscribe, session.getPlan);
  const scenario = draft.mode === "scenario";

  return (
    <SetupGroup
      title={scenario ? "Message for the agent" : "Message and run limits"}
      detail={[message.trim() && "Message added", !scenario && summary(draft)].filter(Boolean).join(" · ")}
      defaultOpen={!!message}
      fields={limitFields}
    >
      <AutoGrowingField
        label="Message for the agent"
        hideLabel={scenario}
        placeholder="Optional. Tell the agent how to plan the research."
        maxLength={researchTextLimit}
        value={message}
        editable={!busy}
        onChangeText={(text) => session.write(text)}
        returnKeyType="default"
        submitBehavior="newline"
      />
      {!scenario && <StopConditions {...controls} planning />}
    </SetupGroup>
  );
}

export function StopConditions({ planning, ...controls }: Controls & { planning?: boolean }) {
  const { draft, change, busy } = controls;
  const c = useColors();
  const type = useTypography();
  const measured = draft.mode === "measure";

  const manual =
    draft.unlimited &&
    !draft.maxMinutes.trim() &&
    !draft.budgetUsd.trim() &&
    !draft.stopOnExhaustion &&
    (!measured || (!draft.target.trim() && !draft.patience.trim()));

  return (
    <>
      <View style={{ gap: 4 }}>
        <Text
          accessibilityRole="header"
          style={[type.body, weightedFont(type.body.fontFamily, "semibold"), { color: c.text }]}
        >
          Run limits
        </Text>
        <Notice>
          {planning
            ? "The agent can suggest lower limits. Only you can raise them."
            : "Canopy checks limits between steps. The first limit you reach ends the run."}
        </Notice>
      </View>
      <View>
        <Expand open={!draft.unlimited}>
          <RunInput controls={controls} field="rounds" label="Maximum rounds" keyboardType="number-pad">
            <Notice>
              {measured
                ? "Canopy measures the baseline, then tests one proposal per round."
                : "The agent checks one hypothesis per round."}
            </Notice>
          </RunInput>
        </Expand>
        <Checkbox
          label="Run without a round limit"
          checked={draft.unlimited}
          disabled={busy}
          onChange={(unlimited) => change({ unlimited })}
        />
      </View>
      <Pair compact>
        <RunInput
          controls={controls}
          field="maxMinutes"
          label="Time limit (min)"
          keyboardType="decimal-pad"
          placeholder="No limit"
        >
          <Notice>Time includes pauses.</Notice>
        </RunInput>
        <RunInput
          controls={controls}
          field="budgetUsd"
          label="Model budget (USD)"
          keyboardType="decimal-pad"
          placeholder="No limit"
        />
      </Pair>
      <Notice>
        The budget covers reported or estimated model costs only. A single turn can exceed it. Canopy stops a budgeted
        run if it can’t determine the cost.
      </Notice>
      {measured && (
        <Pair>
          <RunInput
            controls={controls}
            field="target"
            label="Target value"
            keyboardType={Platform.OS === "ios" ? "numbers-and-punctuation" : "numeric"}
          >
            <Notice>
              Stop when an eligible result reaches this value or {draft.direction === "min" ? "lower" : "higher"}.
            </Notice>
          </RunInput>
          <RunInput controls={controls} field="patience" label="Rounds without improvement" keyboardType="number-pad">
            <Notice>Only results that meet the limits count as improvements.</Notice>
          </RunInput>
        </Pair>
      )}
      <Checkbox
        label="Let the agent stop when it runs out of hypotheses"
        checked={!!draft.stopOnExhaustion}
        disabled={busy}
        onChange={(stopOnExhaustion) => change({ stopOnExhaustion })}
      />
      {manual && (
        <Alert tone="warning" title="No automatic stop">
          The run can keep using model and worker time. Set a limit or stop the run manually.
        </Alert>
      )}
    </>
  );
}
