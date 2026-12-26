import { Platform, Text, View } from "react-native";
import { Checkbox } from "../../../ui/Checkbox";
import { Alert, Notice } from "../../../ui/components";
import { Expand } from "../../../ui/MotionViews";
import { useColors, useTypography, weightedFont } from "../../../ui/theme";
import { Pair, RunInput, type Controls } from "./RunField";

export function StopConditions(controls: Controls) {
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
          When to stop
        </Text>
        <Notice>
          Canopy checks limits between steps. The first limit reached ends the run. Leave optional limits blank to skip
          them.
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
      <Pair>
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
