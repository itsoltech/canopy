<script lang="ts">
  import type { Trigger } from "@canopy/domain/automations";
  import timeZones from "@canopy/ui/timezones";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import SchedulePreview from "#lib/features/schedules/SchedulePreview.svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import PickerTrigger from "#lib/shared/ui/PickerTrigger.svelte";
  import SearchPicker from "#lib/shared/ui/SearchPicker.svelte";
  import ChoiceField from "./ChoiceField.svelte";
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
  const zoneId = $props.id();
  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const projects = $derived(
    overview.ownProjects
      .filter((project) => !project.archivedAt && (step.kind === "thread" || project.kind !== "scratch"))
      .map((project) => ({ value: project.id, label: project.name, tooltip: project.name })),
  );

  function setTrigger(kind: Trigger["kind"]) {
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
        onchange({ kind, cron: "0 9 * * 1-5", timezone: localZone });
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
      label="Project"
      options={projects}
      value={source.projectId}
      placeholder={projects.length ? "Choose a project" : "No local projects"}
      onchange={(projectId) => onchange({ ...source, projectId })}
    />
    {#if !projects.length}
      <p class="text-sm/5 text-muted">Add a project on this computer to use this trigger.</p>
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
    {@const schedule = step}
    <Field label="Cron expression" description="Minute, hour, day of month, month, day of week.">
      <Input
        value={schedule.cron}
        maxlength={256}
        spellcheck={false}
        class="font-mono"
        oninput={(event) => onchange({ ...schedule, cron: event.currentTarget.value })}
      />
    </Field>
    <div class="grid min-w-0 gap-1.5">
      <label for={zoneId} class="text-base/6 font-medium sm:text-sm/6">Time zone</label>
      <SearchPicker
        label="Choose a time zone"
        searchLabel="Search time zones"
        virtual
        items={[...new Set([localZone, schedule.timezone, ...timeZones])]}
        key={(zone) => zone}
        text={(zone) => zone}
        value={schedule.timezone}
        onselect={(timezone) => onchange({ ...schedule, timezone })}
      >
        {#snippet trigger(props)}
          <PickerTrigger
            {...props}
            id={zoneId}
            text={schedule.timezone}
            title={schedule.timezone}
            icon="chevron-up-down"
          />
        {/snippet}
      </SearchPicker>
    </div>
    {#if schedule.cron.trim()}
      <SchedulePreview cron={schedule.cron} timezone={schedule.timezone} />
    {/if}
  {:else}
    <p class="text-sm/5 text-muted">This automation runs only when you start it.</p>
  {/if}
</div>
