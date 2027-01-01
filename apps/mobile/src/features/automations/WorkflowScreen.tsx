import { useMemo, useState } from "react";
import { router, useLocalSearchParams, usePreventRemove } from "expo-router";
import { View } from "react-native";
import type { Draft } from "@canopy/domain/automation-editor";
import { useScheduleHistory } from "../settings/SchedulePattern";
import { isTrigger, type FlowGraph } from "@canopy/domain/automations";
import type { ui } from "@canopy/contracts";
import { Button, Notice, ScreenHeader, Segmented } from "../../ui/components";
import { SettingsDensity } from "../../ui/density";
import { ScreenFrame } from "../../ui/ScreenFrame";
import { ScreenScroll } from "../../ui/ScreenScroll";
import { ListSkeleton } from "../../ui/Skeleton";
import { confirm } from "../../ui/Confirm";
import { useSession } from "../../state/session";
import { useWorkflows, type Workflow } from "./resource";
import { orderedSteps, workflowDraft, workflowIssue, type WorkflowInput } from "./workflow-graph";
import { StepSheet } from "./Steps";
import { EditorContent, type Tab } from "./EditorContent";

type Start = Draft & { existing?: ui.Automation; runs?: boolean; openStep?: string };

function fromItem(row: Workflow, mode?: string): Start | undefined {
  if (!row.flow) return;
  const { item, flow } = row;

  return mode === "duplicate"
    ? { flow, name: ("Copy of " + item.name).slice(0, 100) }
    : { flow, name: item.name, existing: item, runs: mode === "runs" };
}

export function WorkflowScreen({ input }: { input?: WorkflowInput } = {}) {
  const { session } = useSession();

  const { id, mode, template, discovery } = useLocalSearchParams<{
    id?: string;
    mode?: string;
    template?: string;
    discovery?: string;
  }>();

  return (
    <SettingsDensity.Provider value={true}>
      <OpenWorkflow
        key={JSON.stringify([session?.deviceId, session?.fingerprint, id, mode, template, discovery])}
        id={input ? undefined : id}
        mode={mode}
        input={input ?? { template }}
      />
    </SettingsDensity.Provider>
  );
}

function OpenWorkflow({ id, mode, input }: { id?: string; mode?: string; input: WorkflowInput }) {
  const resource = useWorkflows();
  const { items, error, refresh } = resource;
  const row = items?.find(({ item }) => item.id === id);

  // A refresh may update the run history, never the draft's original revision.
  const [start, setStart] = useState<Start | undefined>(() => (id ? undefined : workflowDraft(input)));

  if (!start && row?.flow) setStart(fromItem(row, mode));

  if (!start)
    return (
      <ScreenFrame fullWindow header={<ScreenHeader title="Workflow" />}>
        <ScreenScroll>
          {error || items ? (
            <>
              <Notice error>
                {error || (row ? "Update the app to edit this workflow." : "This workflow no longer exists.")}
              </Notice>
              <Button title="Refresh" onPress={refresh} />
            </>
          ) : (
            <ListSkeleton />
          )}
        </ScreenScroll>
      </ScreenFrame>
    );

  return <Editor start={start} resource={resource} current={row?.item} />;
}

type EditorProps = { start: Start; resource: ReturnType<typeof useWorkflows>; current?: ui.Automation };

function useDraft({ start, resource, current }: EditorProps) {
  const { action, error } = resource;
  const { existing } = start;
  const [tab, setTab] = useState<Tab>(start.runs ? "runs" : "steps");
  const [name, setName] = useState(start.name);
  const [enabled, setEnabled] = useState(existing?.enabled ?? false);
  const [flow, setFlow] = useState(start.flow);
  const [selected, setSelected] = useState(start.openStep ?? "");
  const [sheet, setSheet] = useState(start.openStep ?? "");
  const [checked, setChecked] = useState(false);
  const [failure, setFailure] = useState(false);
  const [leaving, setLeaving] = useState<"saved" | "discarded">();
  const dirty = flow !== start.flow || name !== start.name || enabled !== (existing?.enabled ?? false);
  const changed = !action.busy && !leaving && !!existing && !!resource.items && existing.revision !== current?.revision;

  const disable = usePreventRemove(!leaving && (dirty || action.busy), ({ repeat }) => {
    if (!action.busy)
      confirm({
        title: "Discard changes?",
        description: "Your unsaved changes will be lost.",
        confirm: "Discard changes",
        action: () => {
          setLeaving("discarded");
          repeat();
        },
      });
  });

  const trigger = flow.nodes.map((node) => node.step).find(isTrigger);
  const issue = checked ? workflowIssue(flow) : undefined;
  const nameError = checked && !name.trim();

  const alerts = nameError
    ? "Name this workflow before saving."
    : issue?.message || (failure && action.inlineError) || error;

  function edit(id: string) {
    if (id) setSelected(id);
    setSheet(id);
  }

  function change(next: FlowGraph) {
    setFailure(false);
    setFlow(next);
  }

  async function save() {
    setFailure(false);
    setChecked(true);

    if (!name.trim()) {
      setTab("steps");

      return;
    }

    const problem = workflowIssue(flow);

    if (problem) {
      if (problem.id) edit(problem.id);

      return;
    }

    const result = await action.run((api) =>
      api.saveAutomation({
        id: existing?.id ?? "",
        revision: existing?.revision ?? 0,
        name,
        enabled,
        graphJson: JSON.stringify(flow),
      }),
    );

    if (!result) {
      setFailure(true);

      return;
    }

    setLeaving("saved");
    disable();

    if (router.canGoBack()) router.back();
    else router.replace("/automations");
  }

  return {
    // Keep the busy layout mounted until the screen is gone. Flattening it while
    // Android removes the screen can reparent views during the native transition.
    saving: action.busy || leaving === "saved",
    flow,
    trigger,
    tab,
    setTab,
    sheet,
    issue,
    changed,
    alerts,
    name,
    enabled,
    edit,
    change,
    selected,
    save,
    onName: (value: string) => {
      setName(value);
      setFailure(false);
    },
    onEnabled: (value: boolean) => {
      setEnabled(value);
      setFailure(false);
    },
  };
}

function Editor(props: EditorProps) {
  const {
    start: { existing },
    current,
    resource: { refresh, loading },
  } = props;

  const {
    saving,
    flow,
    trigger,
    tab,
    setTab,
    sheet,
    issue,
    changed,
    alerts,
    name,
    enabled,
    edit,
    change,
    selected,
    save,
    onName,
    onEnabled,
  } = useDraft(props);

  const ordered = useMemo(() => orderedSteps(flow), [flow]);
  const schedule = useScheduleHistory();

  if (!trigger) return null;
  const controls = { flow, trigger, change, edit, ordered, schedule };

  return (
    <ScreenFrame
      fullWindow
      header={
        <View>
          <ScreenHeader
            title={name.trim() || "New workflow"}
            right={
              <Button
                title="Save"
                size="sm"
                variant="primary"
                busy={saving}
                disabled={changed}
                onPress={() => void save()}
              />
            }
          />
          <View style={{ paddingHorizontal: 16, paddingVertical: 8, gap: 6 }}>
            <Segmented<Tab>
              value={tab}
              onChange={setTab}
              options={[
                { value: "steps", label: "Steps" },
                { value: "graph", label: "Graph" },
                { value: "preview", label: "Preview" },
                ...(existing ? [{ value: "runs" as const, label: "Runs" }] : []),
              ]}
            />
            {changed ? (
              <Notice error>This workflow changed. Reopen it from Automations to see the latest version.</Notice>
            ) : alerts ? (
              <Notice error>{alerts}</Notice>
            ) : null}
          </View>
        </View>
      }
    >
      <View collapsable={false} style={{ flex: 1 }} pointerEvents={saving ? "none" : "auto"}>
        <EditorContent
          tab={tab}
          controls={controls}
          selected={selected}
          name={name}
          enabled={enabled}
          onName={onName}
          onEnabled={onEnabled}
          item={current}
          refresh={refresh}
          refreshing={loading}
        />
      </View>
      {sheet ? (
        <StepSheet controls={controls} id={sheet} problem={issue?.id === sheet ? issue.message : undefined} />
      ) : null}
    </ScreenFrame>
  );
}
