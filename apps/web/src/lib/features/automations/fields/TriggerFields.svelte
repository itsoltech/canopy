<script lang="ts">
  import type { Trigger } from "@canopy/domain/automations";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import { userTimeZone } from "#lib/shared/ui/date-time.ts";
  import { getEditor } from "../canvas.svelte.ts";
  import ChoiceField from "./ChoiceField.svelte";
  import ScheduleFields from "./ScheduleFields.svelte";
  import { events, pullEvents, threadEvents, trackers, triggers } from "@canopy/domain/automation-choices";

  let {
    step,
    onchange,
    class: className,
  }: {
    step: Trigger;
    onchange: (next: Trigger) => void;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();
  const { schedule } = getEditor().canvas;

  const projects = $derived(
    overview.ownProjects
      .filter((project) => !project.archivedAt && (step.kind === "thread" || project.kind !== "scratch"))
      .map((project) => ({ value: project.id, label: project.name, tooltip: project.name })),
  );

  function setTrigger(kind: Trigger["kind"]) {
    if (step.kind === "cron") schedule.previous = step;

    switch (kind) {
      case "issue":
        onchange({ kind, provider: "github", event: "created", projectId: "" });
        break;
      case "pull":
        onchange({ kind, event: "opened", projectId: "" });
        break;
      case "thread":
        onchange({ kind, event: "completed", projectId: "" });
        break;
      case "cron":
        onchange(schedule.previous ?? { kind, cron: "0 9 * * 1-5", timezone: userTimeZone() });
        break;
      case "manual":
        onchange({ kind });
    }
  }
</script>

<div class={["grid min-w-0 grid-cols-1 gap-3", className]}>
  <ChoiceField label="Trigger" value={step.kind} options={triggers} onchange={setTrigger} />
  {#if "event" in step}
    {@const source = step}
    <ChoiceField
      data-guide={!source.projectId ? "workflow-project" : undefined}
      label="Project"
      options={projects}
      value={source.projectId}
      placeholder={projects.length ? "Choose a project" : "No local projects"}
      onchange={(projectId) => onchange({ ...source, projectId })}
    />
    {#if !projects.length}
      <p data-guide="workflow-no-project" class="text-sm/5 text-muted">
        Add a project on this computer to use this trigger.
      </p>
    {/if}
    {#if source.kind === "issue"}
      {@const issue = source}
      <ChoiceField
        label="Tracker"
        options={trackers}
        value={issue.provider}
        onchange={(provider) => onchange({ ...issue, provider })}
      />
      <ChoiceField
        label="Issue event"
        options={events.filter(({ value }) => issue.provider !== "github" || value !== "priorityChanged")}
        value={issue.event}
        placeholder="Choose an issue event"
        onchange={(event) => onchange({ ...issue, event })}
      />
      {#if issue.provider === "github" && issue.event === "priorityChanged"}
        <Alert tone="warning">Only Jira and Linear support priority changes. Choose another event or tracker.</Alert>
      {/if}
    {:else if source.kind === "pull"}
      {@const pull = source}
      <ChoiceField
        label="Pull request event"
        options={pullEvents}
        value={pull.event}
        onchange={(event) => onchange({ ...pull, event })}
      />
      <p class="text-sm/5 text-pretty text-muted">
        Canopy checks GitHub every 2 minutes. Only changes after the first check start this workflow. Direct connections
        track the 60 most recently updated pull requests per repository. Canopy skips incomplete lists from GitHub MCP.
      </p>
    {:else}
      {@const thread = source}
      <ChoiceField
        label="Thread event"
        options={threadEvents}
        value={thread.event}
        onchange={(event) => onchange({ ...thread, event })}
      />
      <p class="text-sm/5 text-pretty text-muted">Only turns you start in this project can trigger the workflow.</p>
    {/if}
  {:else if step.kind === "cron"}
    <ScheduleFields {step} {onchange} />
  {:else}
    <p class="text-sm/5 text-muted">This automation runs only when you start it.</p>
  {/if}
</div>
