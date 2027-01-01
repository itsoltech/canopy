import { events, pullEvents, threadEvents, trackers, triggers } from "@canopy/domain/automation-choices";
import type { Trigger } from "@canopy/domain/automations";
import type { ScheduleHistory } from "../../settings/SchedulePattern";
import { useOverview } from "../../../state/overview";
import { Alert, Notice } from "../../../ui/components";
import { ChoiceField, ProjectField } from "./ChoiceField";
import { ScheduleFields } from "./ScheduleFields";

function initialTrigger(kind: Trigger["kind"]): Trigger {
  switch (kind) {
    case "issue":
      return { kind, provider: "github", event: "created", projectId: "" };
    case "pull":
      return { kind, event: "opened", projectId: "" };
    case "thread":
      return { kind, event: "completed", projectId: "" };
    case "cron":
      return { kind, cron: "0 9 * * 1-5", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" };
    case "manual":
      return { kind };
  }
}

export function TriggerFields({
  step,
  onChange,
  history,
}: {
  step: Trigger;
  onChange: (next: Trigger) => void;
  history: ScheduleHistory;
}) {
  return (
    <>
      <ChoiceField
        label="Trigger"
        value={step.kind}
        options={triggers}
        onChange={(kind) => {
          if (kind === step.kind) return;

          if (step.kind === "cron") history.remember({ previous: step });
          onChange(kind === "cron" && history.previous ? history.previous : initialTrigger(kind));
        }}
      />
      {"event" in step ? (
        <EventFields step={step} onChange={onChange} />
      ) : step.kind === "cron" ? (
        <ScheduleFields step={step} onChange={onChange} history={history} />
      ) : (
        <Notice>This workflow runs only when you start it.</Notice>
      )}
    </>
  );
}

function EventFields({
  step,
  onChange,
}: {
  step: Extract<Trigger, { event: string }>;
  onChange: (next: Trigger) => void;
}) {
  const projects = useOverview().projects.filter(
    (p) => !p.nodeId && !p.archivedAt && (step.kind === "thread" || p.kind !== "scratch"),
  );

  return (
    <>
      <ProjectField
        projects={projects}
        value={step.projectId}
        onChange={(project) => onChange({ ...step, projectId: project.id })}
      />
      {!projects.length && <Notice>Add a project on this computer to use this trigger.</Notice>}
      {step.kind === "issue" ? (
        <>
          <ChoiceField
            label="Tracker"
            options={trackers}
            value={step.provider}
            onChange={(provider) => onChange({ ...step, provider })}
          />
          <ChoiceField
            label="Issue event"
            options={events.filter(({ value }) => step.provider !== "github" || value !== "priorityChanged")}
            value={step.event}
            placeholder="Choose an issue event"
            onChange={(event) => onChange({ ...step, event })}
          />
          {step.provider === "github" && step.event === "priorityChanged" && (
            <Alert tone="warning">
              Only Jira and Linear support priority changes. Choose another event or tracker.
            </Alert>
          )}
        </>
      ) : step.kind === "pull" ? (
        <>
          <ChoiceField
            label="Pull request event"
            options={pullEvents}
            value={step.event}
            onChange={(event) => onChange({ ...step, event })}
          />
          <Notice>
            Canopy checks GitHub every 2 minutes. Only changes after the first check start this workflow. Direct
            connections track the 60 most recently updated pull requests per repository. Canopy skips incomplete lists
            from GitHub MCP.
          </Notice>
        </>
      ) : (
        <>
          <ChoiceField
            label="Thread event"
            options={threadEvents}
            value={step.event}
            onChange={(event) => onChange({ ...step, event })}
          />
          <Notice>Only turns you start in this project can trigger the workflow.</Notice>
        </>
      )}
    </>
  );
}
