import { useRef, useState } from "react";
import { ui } from "@canopy/contracts";
import {
  reflectionGatewayUpdate,
  reflectionModelChoices,
  reflectionWorkerForSave,
} from "@canopy/domain/reflection-models";
import { Code, ConnectError } from "@connectrpc/connect";
import { useOverview } from "../../state/overview";
import { Button, Notice, Sheet } from "../../ui/components";
import { View } from "react-native";
import { PickerSheet } from "../../ui/Picker";
import { Checkbox } from "../../ui/Checkbox";
import { SettingChoice, SettingSelectRow, SettingsGroup, SettingToggle } from "./SettingsGroup";
import { MemoryReflectionModelFields } from "./MemoryReflectionModelFields";

const intervals = [
  { value: 60, label: "Every hour" },
  { value: 360, label: "Every 6 hours" },
  { value: 720, label: "Every 12 hours" },
  { value: 1440, label: "Every 24 hours" },
  { value: 4320, label: "Every 3 days" },
  { value: 10080, label: "Every 7 days" },
];

type Settings = ui.MemoryReflectionSettings;

function useReflectionChoices(draft: Settings, snapshot: ui.MemoryHabitsSnapshot) {
  const overview = useOverview();
  const { projects, models } = snapshot;
  const workerId = reflectionWorkerForSave(snapshot, draft, overview.projects);
  const modelChoices = reflectionModelChoices(models, overview.workers);

  const chosenModel = modelChoices.find(
    (item) =>
      item.provider === draft.provider &&
      item.profileId === (draft.profileId || "native") &&
      item.model === draft.model,
  );

  const missingProjects = draft.projectIds.filter((id) => !projects.some((project) => project.id === id));

  const validProjects = !draft.enabled || (!!draft.projectIds.length && !missingProjects.length);
  const needsModel = draft.enabled || (snapshot.noteReview && draft.reviewNotes);

  const valid =
    validProjects && (!needsModel || (!!chosenModel && (!draft.effort || chosenModel.efforts.includes(draft.effort))));

  const projectHint =
    !projects.length && draft.enabled
      ? "Add a project to turn on habit checks."
      : draft.enabled && !draft.projectIds.length
        ? "Choose at least one project to turn on habit checks."
        : draft.enabled && missingProjects.length
          ? "Remove unavailable projects to turn on habit checks."
          : undefined;

  return { modelChoices, chosenModel, missingProjects, projectHint, valid, workerId };
}

function hasChanges(saved: Settings, draft: Settings) {
  return (
    saved.enabled !== draft.enabled ||
    !!saved.reviewNotes !== !!draft.reviewNotes ||
    !!saved.reviewThreadHistory !== !!draft.reviewThreadHistory ||
    saved.intervalMinutes !== draft.intervalMinutes ||
    saved.provider !== draft.provider ||
    saved.profileId !== draft.profileId ||
    saved.model !== draft.model ||
    saved.effort !== draft.effort ||
    saved.projectIds.length !== draft.projectIds.length ||
    saved.projectIds.some((id) => !draft.projectIds.includes(id))
  );
}

type ReflectionProps = {
  settings: Settings;
  snapshot: ui.MemoryHabitsSnapshot;
  onSave: (draft: Settings) => Promise<void>;
  onReload: () => Promise<void>;
  onClose: () => void;
};

function useReflectionForm({ settings, snapshot, onSave, onReload, onClose }: ReflectionProps) {
  const [draft, setDraft] = useState(settings);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef(false);
  const choices = useReflectionChoices(draft, snapshot);
  const changedElsewhere = draft.revision !== settings.revision;
  const changed = hasChanges(settings, draft);
  const needsUpdate = changed && choices.valid && choices.workerId === undefined;
  const canSave = !changedElsewhere && choices.valid && changed && !needsUpdate;

  function change(patch: Partial<Settings>) {
    setError("");
    setDraft((current) => ({ ...current, ...patch }));
  }

  async function save() {
    if (saving.current || !canSave || choices.workerId === undefined) return;
    saving.current = true;
    setBusy(true);
    setError("");

    try {
      await onSave({
        ...draft,
        reviewNotes: snapshot.noteReview ? (draft.reviewNotes ?? false) : undefined,
        reviewThreadHistory:
          snapshot.noteReview && settings.reviewThreadHistory !== undefined
            ? !!draft.reviewNotes && !!draft.reviewThreadHistory
            : undefined,
        workerId: choices.workerId,
        profileId: draft.provider ? draft.profileId || "native" : "",
      });
      onClose();
    } catch (cause) {
      const { code } = ConnectError.from(cause);

      if (code === Code.Aborted || code === Code.FailedPrecondition) {
        setError("Habit settings changed. Close this sheet and refresh habits.");
        await onReload();
      } else if (code === Code.InvalidArgument) {
        setError(
          draft.enabled
            ? "Could not save habit settings. Check the projects, model and reasoning effort."
            : "Could not save habit settings. Check the model and reasoning effort.",
        );
        await onReload();
      } else {
        setError("Could not save habit settings. Check the connection and retry.");
      }
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function loadLatest() {
    setDraft(settings);
    setError("");
  }

  return { draft, busy, error, choices, changedElsewhere, needsUpdate, canSave, change, save, loadLatest };
}

export function MemoryReflectionSheet(props: ReflectionProps) {
  const { settings, snapshot, onClose } = props;

  const { draft, busy, error, choices, changedElsewhere, needsUpdate, canSave, change, save, loadLatest } =
    useReflectionForm(props);

  return (
    <Sheet
      title="Configure habits"
      visible
      onClose={onClose}
      footer={
        <Button title="Save changes" variant="primary" busy={busy} disabled={!canSave} onPress={() => void save()} />
      }
    >
      <SettingsGroup>
        <SettingToggle
          title="Learn from repeated requests"
          description="Canopy suggests habits based on your messages in selected projects."
          value={draft.enabled}
          disabled={busy}
          onChange={(enabled) => change({ enabled })}
        />
        <HabitProjects
          projects={snapshot.projects}
          missing={choices.missingProjects}
          description={choices.projectHint}
          selected={draft.projectIds}
          busy={busy}
          onChange={(projectIds) => change({ projectIds })}
        />
      </SettingsGroup>
      {snapshot.noteReview && <NoteReviewOptions settings={settings} draft={draft} busy={busy} onChange={change} />}
      <MemoryReflectionModelFields
        choices={choices.modelChoices}
        selected={choices.chosenModel}
        draft={draft}
        busy={busy}
        onChange={change}
      >
        <SettingChoice
          title={snapshot.noteReview ? "Schedule" : "Check for habits"}
          description={
            snapshot.noteReview ? "Habit checks and note reviews share the same schedule and model." : undefined
          }
          value={draft.intervalMinutes}
          options={intervals}
          disabled={busy}
          onChange={(intervalMinutes) => change({ intervalMinutes })}
        />
      </MemoryReflectionModelFields>
      {changedElsewhere ? (
        <>
          <Notice error>Habit settings changed. Review the latest version before saving.</Notice>
          <Button title="Use latest settings" disabled={busy} onPress={loadLatest} />
        </>
      ) : needsUpdate ? (
        <Notice>{reflectionGatewayUpdate}</Notice>
      ) : error ? (
        <Notice error>{error}</Notice>
      ) : null}
    </Sheet>
  );
}

function NoteReviewOptions({
  settings,
  draft,
  busy,
  onChange,
}: {
  settings: Settings;
  draft: Settings;
  busy: boolean;
  onChange: (patch: Partial<Settings>) => void;
}) {
  const supportsHistory = settings.reviewThreadHistory !== undefined;

  function toggleReviews(reviewNotes: boolean) {
    if (!reviewNotes && supportsHistory) onChange({ reviewNotes, reviewThreadHistory: false });
    else onChange({ reviewNotes });
  }

  return (
    <SettingsGroup>
      <SettingToggle
        title="Review all memory notes"
        description="Canopy sends note contents from all projects, workers, bots and conversations to the selected model in batches."
        value={draft.reviewNotes ?? false}
        disabled={busy}
        onChange={toggleReviews}
      >
        <Notice>A review can take several model calls. You approve each edit or deletion.</Notice>
        <Notice>The model compares notes only within the same scope. It doesn’t check outside sources.</Notice>
        {!settings.reviewNotes && (
          <Notice>When you turn on note reviews, the first usually starts within 30 seconds.</Notice>
        )}
      </SettingToggle>
      {draft.reviewNotes && supportsHistory && (
        <SettingToggle
          title="Use related thread history"
          description="For project and worker notes, the model can also see excerpts from linked threads, including archived threads."
          value={draft.reviewThreadHistory ?? false}
          disabled={busy}
          onChange={(reviewThreadHistory) => onChange({ reviewThreadHistory })}
        >
          <Notice>Excerpts come from your messages and final replies from agents and subagents.</Notice>
        </SettingToggle>
      )}
      {settings.reviewThreadHistory && !draft.reviewThreadHistory && (
        <Notice>
          {draft.reviewNotes
            ? "Saving removes pending suggestions based on thread history."
            : "Saving also turns off thread history for note reviews. Canopy removes pending suggestions based on that history."}
        </Notice>
      )}
    </SettingsGroup>
  );
}

function HabitProjects({
  projects,
  missing,
  description,
  selected,
  busy,
  onChange,
}: {
  projects: ui.MemoryReflectionProject[];
  missing: string[];
  description?: string;
  selected: string[];
  busy: boolean;
  onChange: (ids: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const all = !!projects.length && !missing.length && selected.length === projects.length;

  const options = [
    ...projects.map(({ id, name }) => ({ value: id, label: name })),
    ...missing.map((id) => ({ value: id, label: "Unavailable project" })),
  ];

  const summary = all
    ? "All projects"
    : selected.length
      ? `${selected.length.toLocaleString()} selected`
      : options.length
        ? "Choose projects"
        : "No projects";

  return (
    <SettingSelectRow
      title="Projects"
      description={description}
      value={summary}
      expanded={open}
      disabled={busy || !options.length}
      onPress={() => setOpen(true)}
    >
      <PickerSheet
        title="Projects"
        search="Find a project"
        visible={open}
        selected={selected}
        sections={[{ options }]}
        header={
          !!projects.length && (
            <View style={{ paddingHorizontal: 16 }}>
              <Checkbox
                label="All projects"
                checked={all}
                onChange={(checked) => onChange(checked ? projects.map((project) => project.id) : [])}
              />
            </View>
          )
        }
        onSelect={(id) =>
          onChange(selected.includes(id) ? selected.filter((value) => value !== id) : [...selected, id])
        }
        onClose={() => setOpen(false)}
      />
    </SettingSelectRow>
  );
}
