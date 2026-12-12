import { useEffect, useState, useSyncExternalStore } from "react";
import { Text, View } from "react-native";
import * as Linking from "expo-linking";
import type { github } from "@canopy/contracts";
import { attemptInfo, attemptView, JobAttempts, type Evidence } from "@canopy/client-state/job-attempts";
import { useSession } from "../../state/session";
import { Button, Sheet } from "../../ui/components";
import { PickerSheet, SelectField, type PickerOption } from "../../ui/Picker";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { useColors, useTypography } from "../../ui/theme";
import { CheckStateIcon } from "./CheckStateIcon";

function JobPicker({
  label,
  value,
  options,
  select,
}: {
  label: string;
  value: string;
  options: PickerOption<string>[];
  select: (id: string) => void;
}) {
  const anchor = usePickerAnchor();
  const [open, setOpen] = useState(false);

  return (
    <>
      <SelectField
        ref={anchor}
        label={label}
        value={options.find((o) => o.value === value)?.label ?? "Choose a job"}
        onPress={() => setOpen(true)}
        expanded={open}
        compact
      />
      <PickerSheet
        anchor={anchor}
        title={label}
        visible={open}
        onClose={() => setOpen(false)}
        value={value}
        sections={[{ options }]}
        onSelect={(id) => {
          setOpen(false);
          select(id);
        }}
      />
    </>
  );
}

function JobAttempt({
  job,
  detail,
  showError,
  ambiguous,
}: {
  job: github.PullRequestJob;
  detail: Evidence | undefined;
  showError: () => void;
  ambiguous: boolean;
}) {
  const c = useColors();
  const type = useTypography();
  const { look, started, duration, url, jobUrl, failed } = attemptInfo(job);

  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <CheckStateIcon look={look} />
        <Text style={[type.body, { color: c.text, flex: 1 }]}>{look.label}</Text>
        {!!duration && <Text style={[type.small, { color: c.text, fontVariant: ["tabular-nums"] }]}>{duration}</Text>}
      </View>
      {!!started && <Text style={[type.small, { color: c.muted }]}>{started}</Text>}
      {ambiguous && !!jobUrl && (
        <Button title={`Open job ${job.id}`} variant="text" size="sm" onPress={() => void Linking.openURL(jobUrl)} />
      )}
      {!!url && (
        <Button
          title="Open run on GitHub"
          label={`Open run for attempt ${job.attempt} on GitHub`}
          size="sm"
          variant="text"
          onPress={() => void Linking.openURL(url)}
        />
      )}
      {detail && (
        <Text accessibilityLiveRegion="polite" style={[type.small, { color: c.muted }]}>
          {detail.label}
        </Text>
      )}
      {!!detail?.text && (
        <Text selectable style={[type.mono, { color: c.text, backgroundColor: c.inset, padding: 12, borderRadius: 8 }]}>
          {detail.text}
        </Text>
      )}
      {failed && (!detail || detail.retry) && (
        <Button size="sm" title={detail?.retry ? "Retry" : "Show first error"} onPress={showError} />
      )}
    </View>
  );
}

export function JobAttemptsSheet({
  snapshot,
  check,
  onClose,
}: {
  snapshot: github.PullRequestSnapshot;
  check: github.PullRequestCheck;
  onClose: () => void;
}) {
  const { client } = useSession();
  const c = useColors();
  const type = useTypography();

  const [history] = useState(
    () =>
      new JobAttempts(
        {
          list: (r) => client!.api.listPullRequestCheckJobs(r),
          error: (r) => client!.api.getPullRequestJobLog(r),
        },
        snapshot.summary?.ref?.id ?? "",
        snapshot.summary?.headSha ?? "",
        check.runId,
        check.name,
      ),
  );

  const state = useSyncExternalStore(history.subscribe, history.read);
  const view = attemptView(state);

  useEffect(() => {
    void history.load();
  }, [history]);

  return (
    <Sheet visible title="Job attempts" onClose={onClose}>
      <View style={{ gap: 12 }}>
        <Text style={[type.body, { color: c.text }]}>{state.name}</Text>
        <Text selectable style={[type.mono, { color: c.muted }]}>
          {history.headSha.slice(0, 7)}
        </Text>
        {state.problem ? (
          <>
            <Text accessibilityRole="alert" style={[type.body, { color: c.text }]}>
              {state.problem}
            </Text>
            <Button title="Retry" onPress={() => void history.load(true)} />
          </>
        ) : state.busy && !state.jobs.length ? (
          <Text style={[type.body, { color: c.muted }]}>Loading attempts…</Text>
        ) : (
          <>
            {!!view.names.length && (state.name !== check.name || !view.visible.length) && (
              <JobPicker
                label="Job"
                value={state.name}
                options={view.names}
                select={(name) => history.selectJob(name)}
              />
            )}
            {!!view.notice && <Text style={[type.small, { color: c.muted }]}>{view.notice}</Text>}
            {!!state.cursor && <Button title="Load more jobs" busy={state.busy} onPress={() => void history.load()} />}
            {view.visible.map((job, index) => (
              <View
                key={view.choose ? index : job.id}
                style={{ gap: 8, borderTopWidth: 1, borderTopColor: c.line, paddingTop: 12 }}
              >
                {view.choose ? (
                  <JobPicker
                    label={index ? "With" : "Compare"}
                    value={job.id}
                    options={view.options(index)}
                    select={(id) => history.selectAttempt(index, id)}
                  />
                ) : (
                  <Text accessibilityRole="header" style={[type.body, { color: c.text }]}>
                    Attempt {job.attempt}
                  </Text>
                )}
                <JobAttempt
                  job={job}
                  detail={state.evidence.get(job.id)}
                  showError={() => void history.showError(job)}
                  ambiguous={view.ambiguous}
                />
              </View>
            ))}
          </>
        )}
      </View>
    </Sheet>
  );
}
