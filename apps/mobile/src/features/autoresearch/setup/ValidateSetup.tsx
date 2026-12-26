import type { parseResearchValidation, ResearchConfig } from "@canopy/domain/autoresearch";
import { reviewedSelection } from "@canopy/ui/autoresearch-plans";
import { useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { Checkbox } from "../../../ui/Checkbox";
import { Alert, Button, Notice, Sheet } from "../../../ui/components";
import { useColors, useTypography } from "../../../ui/theme";
import { researchFailure, useResearchPlans } from "../resource";
import { FileVersions } from "../SavedFiles";
import { AgentRoles, PoolDetails } from "../WorkerPlan";
import { setupValues, SetupValues } from "./SetupValues";
import type { usePlacement } from "./Placement";
import type { Controls } from "./RunField";
import type { RunDraft } from "./config";

type Validation = ReturnType<typeof parseResearchValidation>;

type Check = { draft: RunDraft; result?: Validation; failure?: string; submitted?: boolean };

interface Props extends Controls {
  read: () => ResearchConfig | undefined;
  onStart: (config: ResearchConfig) => void;
  error: string;
  target: ReturnType<typeof usePlacement>;
}

function Consent({ draft, change, busy }: Controls) {
  const scenario = draft.mode === "scenario";
  const isolated = !!draft.advanced.containerImage?.trim();
  const { fleet } = draft;
  const multiple = !scenario && fleet.enabled && !!(fleet.poolId || fleet.workspaceIds.length);

  return (
    <View style={{ gap: 12 }}>
      <Alert
        tone="warning"
        title={multiple ? "All workers must allow Full access" : "The worker must allow Full access"}
      >
        {scenario
          ? "Validation runs the worker’s configured command with local access. The scenario file sets the limits and costs. Review both before continuing."
          : isolated
            ? "Canopy runs the evaluator and proposed changes in Docker. Check the image, script and allowed files before continuing."
            : "The evaluator can access local files and the network on each worker without asking for approval. Only use scripts you trust."}
      </Alert>
      {!scenario && fleet.enabled && !!fleet.dataPaths.trim() && (
        <Notice>
          Validation saves a copy of each listed input on the primary worker, including uncommitted files. Leave out
          secrets.
        </Notice>
      )}
      <Checkbox
        checked={draft.trusted}
        disabled={busy}
        onChange={(trusted) => change({ trusted })}
        label={scenario ? "I trust this command and scenario file" : "I trust this code and its dependencies"}
      />
    </View>
  );
}

function Preview({ result, target }: { result: Validation; target: Props["target"] }) {
  const c = useColors();
  const type = useTypography();
  const { config, summary, revision } = result;
  const { fleet, assignments } = config;
  const values = setupValues(config);
  values.delete("Research question");

  if (revision) values.set("Commit", revision);

  if (fleet) {
    values.set("Maximum parallel trials", fleet.parallelism.toLocaleString());

    const additional = fleet.workspaceIds.map((id) => {
      const place = target.places.find(({ workspace }) => workspace.id === id);

      return place
        ? [place.worker.name, place.workspace.rootPath || place.workspace.label].join(" · ")
        : "Unavailable worker";
    });

    if (additional.length) values.set("Additional project workers", additional.join("\n"));

    if (fleet.outputPaths.length) values.set("Output files to save", fleet.outputPaths.join("\n"));
  }

  const where = [target.scratch ? "No project" : target.project?.name, target.worker?.name, target.workspace?.rootPath]
    .filter(Boolean)
    .join(" · ");

  const model = [config.scenarioPath && "Planning model", target.models.group?.title, config.model]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <Text selectable style={[type.body, { color: c.text }]}>
        {config.question}
      </Text>
      <Text selectable style={[type.small, { color: c.soft }]}>
        {where}
        {!assignments?.length && "\n" + model}
      </Text>
      {!!summary && (
        <Text selectable style={[type.body, { color: c.text }]}>
          {summary}
        </Text>
      )}
      {!!assignments?.length && <AgentRoles config={config} />}
      <SetupValues values={values} />
      {!!fleet?.inputs?.length && (
        <View style={{ gap: 8 }}>
          <Text style={[type.small, { color: c.muted }]}>Input versions</Text>
          <FileVersions files={fleet.inputs} />
        </View>
      )}
      {fleet?.pool && (
        <>
          <PoolDetails pool={fleet.pool} />
          <Notice>
            {fleet.pool.estimatedUsd
              ? "The pool limit covers each requested worker at its hourly rate for the full runtime limit."
              : "Without an hourly rate, this limit can’t cap provider fees. Check the provider’s rates."}{" "}
            Storage and transfers can cost extra. Models use a separate budget.
          </Notice>
          <Alert tone="warning" title="Start only with a trusted pool">
            Keep the validated commit at Git HEAD on the permanent primary worker. When you start, Canopy copies
            committed files and selected inputs to pool workers. They also receive the pool’s agent credentials.
          </Alert>
        </>
      )}
    </>
  );
}

export function ValidateSetup({ read, error, onStart, target, ...controls }: Props) {
  const { draft, busy } = controls;
  const plans = useResearchPlans();
  const focused = useIsFocused();
  const pending = useRef<AbortController | null>(null);
  const [check, setCheck] = useState<Check>();
  const state = check?.draft === draft ? check : undefined;
  const current = state?.result;
  const checking = !!state && !current && !state.failure;
  const consent = draft.mode !== "sources";

  useEffect(
    () => () => {
      pending.current?.abort();
      pending.current = null;
    },
    [draft],
  );

  async function validate() {
    if (busy || pending.current || (consent && !draft.trusted)) return;
    const config = read();

    if (!config) return;
    const controller = new AbortController();
    pending.current = controller;
    setCheck({ draft });

    try {
      const result = await plans.validate(config, controller.signal);

      if (controller.signal.aborted) return;

      if (reviewedSelection(config, result.config)) setCheck({ draft, result });
      else setCheck({ draft, failure: "The gateway didn’t confirm all settings. Update Canopy and validate again." });
    } catch (cause) {
      if (!controller.signal.aborted)
        setCheck({
          draft,
          failure: researchFailure(
            cause,
            "Couldn’t validate this setup. Check the worker and your connection, then try again.",
            "setup",
          ),
        });
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }

  return (
    <>
      {consent && <Consent {...controls} />}
      {!!state?.failure && <Notice error>{state.failure}</Notice>}
      <Button
        variant="primary"
        title="Validate setup"
        busy={checking}
        disabled={busy || (consent && !draft.trusted)}
        onPress={() => void validate()}
      />
      <Sheet
        visible={focused && !!current}
        title="Review setup"
        onClose={() => {
          if (!busy) setCheck(undefined);
        }}
      >
        {current && (
          <>
            <Preview result={current} target={target} />
            {state?.submitted && !!error && <Notice error>{error}</Notice>}
            <Button
              title={draft.mode === "scenario" ? "Start scenario" : consent ? "Start experiment" : "Start research"}
              icon="play"
              variant="primary"
              busy={busy}
              onPress={() => {
                setCheck({ draft, result: current, submitted: true });
                onStart(current.config);
              }}
            />
            <Button title="Edit setup" disabled={busy} onPress={() => setCheck(undefined)} />
          </>
        )}
      </Sheet>
    </>
  );
}
