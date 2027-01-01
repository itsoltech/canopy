<script lang="ts">
  import { create, isMessage } from "@bufbuild/protobuf";
  import { timestampDate, timestampFromDate } from "@bufbuild/protobuf/wkt";
  import { PermissionMode, ui } from "@canopy/contracts";
  import timeZones from "@canopy/ui/timezones";
  import { untrack } from "svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { visibleInThreadList } from "@canopy/client-state/sidebar-threads";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import { permissionLabel } from "#lib/features/threads/labels.ts";
  import { defaultSandboxProfile } from "#lib/features/threads/sandbox-profiles.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import { createSchedule, updateSchedule } from "./api.ts";
  import { frequencies, presetCron, readPreset, type Frequency } from "./presets.ts";
  import type { SchedulePlan } from "./schedule-plan.ts";
  import { describeCron, weekdays, type ThreadSchedulePreset } from "./schedules.ts";
  import { duplicateSchedulePermission, duplicateScheduleTimes } from "@canopy/client-state/schedule-display";
  import NewThreadScheduleFields from "./NewThreadScheduleFields.svelte";
  import SchedulePreview from "./SchedulePreview.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import type { ClassValue } from "svelte/elements";
  import { computerName } from "@canopy/domain/computer-presence";
  import { awayReason } from "#lib/features/computers/computers.ts";

  /**
   * New scheduled task: what to tell the agent, once at a time or repeatedly (a preset or a cron) in a
   * time zone, until a date or for a number of runs. With `threadId` it is for that thread; otherwise
   * you pick one of `threads`. `schedule` edits that task; `template` starts a new task with its settings
   * (Duplicate), leaving the original as it is.
   */
  let {
    open = $bindable(false),
    threadId: fixedThreadId,
    threads = [],
    schedule: editing,
    template,
    preset,
    plan,
    oncreated,
    class: className,
  }: {
    open?: boolean;
    threadId?: string | undefined;
    threads?: readonly ui.Thread[];
    schedule?: ui.Schedule | undefined;
    template?: ui.Schedule | undefined;
    preset?: ThreadSchedulePreset | undefined;
    plan?: SchedulePlan | undefined;
    oncreated?: ((schedule: ui.Schedule) => void) | undefined;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();

  const groups = $derived(
    overview.projects
      .map((project) => ({
        project,
        threads: threads.filter(
          (t) =>
            t.projectId === project.id &&
            t.status !== "archived" &&
            (t.id === template?.threadId || visibleInThreadList(t, devicePreferences.view.includeAutoresearch)),
        ),
      }))
      .filter((g) => g.threads.length > 0),
  );

  // datetime-local wants local "YYYY-MM-DDTHH:MM".
  const local = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

  const nextHour = () => {
    const date = new Date(Date.now() + 3_600_000);
    date.setMinutes(0, 0, 0);

    return date;
  };

  const ownZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const zones = $derived.by(() => {
    return [...new Set([ownZone, timezone, ...timeZones])];
  });

  const repeatReason = $derived.by(() => {
    if (preset?.observedWeekday === undefined) return;

    return preset.frequency === "weekly"
      ? `You ran similar tasks every ${weekdays[preset.observedWeekday]} for 3 weeks.`
      : "You ran similar tasks 3 days in a row.";
  });

  let threadId = $state("");
  let target = $state<"thread" | "new_thread">("thread");
  let newThread = $state<ui.NewThreadSchedule>();
  let sandboxError = $state<string>();
  let concurrency = $state("skip_if_running");
  let name = $state("");
  let prompt = $state("");
  let kind = $state<"once" | "recurring">("once");
  let runAt = $state("");
  let frequency = $state<Frequency>("daily");
  let time = $state("09:00");
  let minute = $state(0);
  let weekday = $state("1");
  let originalCron = $state("");
  let customCron = $state("");
  let timezone = $state(ownZone);
  let ends = $state<"never" | "until" | "count">("never");
  let until = $state("");
  let maxRuns = $state(5);
  let missedPolicy = $state<"run_once" | "skip">("run_once");
  let busy = $state(false);
  let error = $state<string>();
  let expectedVersion = $state(0);
  let formOpening = $state(0);

  const targetThread = $derived(overview.threads.get(threadId) ?? threads.find((thread) => thread.id === threadId));

  // Every opening starts from a fresh form.
  $effect(() => {
    if (!open) return;
    untrack(() => {
      const from = editing ?? template;
      const repeat = !from && fixedThreadId ? preset : undefined;
      const copied = template && !editing ? duplicateScheduleTimes(template, new Date()) : undefined;
      const selectable = (id: string) => groups.some((g) => g.threads.some((t) => t.id === id));
      expectedVersion = editing?.version ?? 0;
      threadId =
        editing?.threadId ||
        fixedThreadId ||
        (template && selectable(template.threadId) ? template.threadId : "") ||
        groups[0]?.threads[0]?.id ||
        "";
      target = plan
        ? "new_thread"
        : from
          ? from.target === "new_thread"
            ? "new_thread"
            : "thread"
          : fixedThreadId || groups.length
            ? "thread"
            : "new_thread";
      const spec = plan?.newThread ?? from?.newThread;
      newThread = spec
        ? create(ui.NewThreadScheduleSchema, {
            ...spec,
            permissionMode: editing || plan ? spec.permissionMode : duplicateSchedulePermission(spec.permissionMode),
          })
        : undefined;
      concurrency = from?.concurrency || "skip_if_running";
      name = from?.configuredName ?? plan?.name ?? "";
      missedPolicy = from?.missedPolicy === "skip" ? "skip" : "run_once";
      prompt = from?.prompt ?? repeat?.prompt ?? plan?.prompt ?? "";
      kind = plan || repeat || from?.kind === "recurring" ? "recurring" : "once";
      runAt = local(copied?.runAt ?? (editing?.runAt ? timestampDate(editing.runAt) : nextHour()));
      originalCron = from?.kind === "recurring" ? from.cron : "";
      const previous = readPreset(originalCron);
      frequency =
        plan?.timing.frequency ??
        repeat?.frequency ??
        previous?.frequency ??
        (from?.kind === "recurring" ? "custom" : "daily");
      customCron = originalCron;
      timezone = from?.timezone || ownZone;
      time = plan?.timing.time ?? repeat?.time ?? previous?.time ?? "09:00";
      minute = Number(time.slice(3));
      weekday =
        plan?.timing.weekday ??
        repeat?.weekday ??
        (repeat?.frequency === "weekly" ? String(repeat.observedWeekday ?? 1) : (previous?.weekday ?? "1"));
      ends = from?.until ? "until" : plan || repeat || from?.maxRuns ? "count" : "never";
      until = local(
        copied?.until ?? (editing?.until ? timestampDate(editing.until) : new Date(Date.now() + 7 * 86_400_000)),
      );
      maxRuns = repeat?.frequency === "weekly" ? 4 : from?.maxRuns || 5;
      error = undefined;
      sandboxError = undefined;
      formOpening++;
    });
  });

  const cron = $derived.by(() => {
    if (frequency === "custom") return customCron.trim().replace(/\s+/g, " ");

    const at = frequency === "hourly" ? `00:${String(minute).padStart(2, "0")}` : time;

    return presetCron({ frequency, time: at, weekday }, originalCron);
  });

  function request(): ui.CreateScheduleRequest | string {
    if (target === "thread" && !threadId) return "Choose a thread.";

    if (target === "new_thread" && (!newThread?.projectId || !newThread.provider))
      return "Choose a project and an agent.";

    if (target === "new_thread" && sandboxError) return sandboxError;

    const destination = {
      target,
      threadId: target === "thread" ? threadId : "",
      ...(target === "new_thread" && newThread && { newThread }),
      concurrency,
      name,
    };

    if (!prompt.trim()) return "Tell the agent what to do.";

    if (kind === "once") {
      const date =
        editing?.runAt && runAt === local(timestampDate(editing.runAt))
          ? timestampDate(editing.runAt)
          : new Date(runAt);

      if (Number.isNaN(date.getTime())) return "Choose when to run it.";

      if (date.getTime() < Date.now() - 60_000) return "Choose a time in the future.";

      return create(ui.CreateScheduleRequestSchema, {
        ...destination,
        prompt: prompt.trim(),
        when: { case: "runAt", value: timestampFromDate(date) },
        missedPolicy,
      });
    }

    if (frequency === "custom" && cron.split(/\s+/).length !== 5)
      return "Enter the minute, hour, day of the month, month and day of the week.";

    if (!cron) return frequency === "hourly" ? "Enter a minute from 0 to 59." : "Choose a time.";

    const end =
      ends === "until"
        ? editing?.until && until === local(timestampDate(editing.until))
          ? timestampDate(editing.until)
          : new Date(until)
        : undefined;

    if (end && (Number.isNaN(end.getTime()) || end.getTime() < Date.now()))
      return "The end date must be in the future.";

    if (ends === "count" && !(maxRuns >= 1)) return "Run it at least once.";

    return create(ui.CreateScheduleRequestSchema, {
      ...destination,
      prompt: prompt.trim(),
      when: { case: "cron", value: cron },
      timezone,
      ...(end && { until: timestampFromDate(end) }),
      ...(ends === "count" && { maxRuns: Math.trunc(maxRuns) }),
      missedPolicy,
    });
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();

    if (busy) return;
    const built = request();

    if (!isMessage(built, ui.CreateScheduleRequestSchema)) {
      error = built;

      return;
    }

    busy = true;
    error = undefined;

    try {
      if (plan) {
        const selected = plan;
        error = await selected.check();

        if (error || !open || selected !== plan) return;
      }

      const schedule = editing
        ? await updateSchedule(
            create(ui.UpdateScheduleRequestSchema, { scheduleId: editing.id, expectedVersion, configuration: built }),
          )
        : await createSchedule(built);

      if (schedule) oncreated?.(schedule);
      open = false;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Could not save the schedule";
    } finally {
      busy = false;
    }
  }
</script>

<Dialog
  bind:open
  title={editing ? "Edit scheduled task" : template ? "Duplicate scheduled task" : "Schedule a task"}
  description={plan
    ? plan.description
    : editing
      ? "Changes apply to work that has not started. Editing keeps this task’s status and run history."
      : template
        ? "Creates a new task with these settings. The original task and its run history stay as they are."
        : preset && target === "thread" && kind === "recurring"
          ? "Results appear in this thread. Pause the task in Thread details → Scheduled tasks."
          : "Send a message at a set time, in an existing thread or a fresh thread for each run."}
  size="lg"
  stickyHeader
  class={["scroll-pt-24", className]}
>
  <form class="grid grid-cols-1 gap-5" onsubmit={submit} novalidate>
    {#if !plan}
      <Field label="Run the task">
        <Select
          name="target"
          data-guide={target === "new_thread"
            ? !newThread?.projectId || !newThread.provider || sandboxError
              ? "schedule-setup"
              : undefined
            : !threadId
              ? "schedule-thread"
              : undefined}
          data-autofocus={editing || template ? true : undefined}
          bind:value={target}
          options={[
            { value: "thread", label: fixedThreadId ? "In this thread" : "In an existing thread" },
            { value: "new_thread", label: "Start a new thread each run" },
          ]}
        />
      </Field>
      {#if target === "new_thread"}
        {#key formOpening}
          <NewThreadScheduleFields
            bind:value={newThread}
            bind:sandboxError
            savedSandboxProfile={editing?.newThread?.sandboxProfile?.profile}
            templateSandboxProfile={template?.newThread?.sandboxProfile?.profile}
            homeId={editing?.id}
          />
        {/key}
      {:else}
        <div class="grid min-w-0 gap-2">
          {#if editing?.target === "thread"}
            <p class="text-base/6 wrap-anywhere text-zinc-500 sm:text-sm/6 dark:text-zinc-400">
              In {targetThread?.title || "the original thread"}. To use another existing thread, create a separate task.
            </p>
          {:else if !fixedThreadId}
            <Field label="Thread" class="min-w-0">
              <Select
                name="threadId"
                bind:value={threadId}
                options={groups.length
                  ? groups.flatMap((group) =>
                      group.threads.map((thread) => ({
                        value: thread.id,
                        label: thread.title,
                        disabled: Boolean(thread.nodeId && awayReason(overview.computer(thread.nodeId))),
                        description: thread.nodeId ? awayReason(overview.computer(thread.nodeId)) : undefined,
                        group: `${group.project.name} · ${group.project.nodeId ? computerName(overview.computer(group.project.nodeId)) : "This computer"}`,
                      })),
                    )
                  : [{ value: "", label: "No threads yet" }]}
              />
            </Field>
          {/if}
          {#if targetThread}
            <p class="text-base/6 wrap-anywhere text-zinc-500 sm:text-sm/5 dark:text-zinc-400">
              Uses thread permissions · {targetThread.permissionMode === PermissionMode.FULL_AUTO
                ? `Sandbox - ${targetThread.sandboxProfile?.profile?.name ?? defaultSandboxProfile.label}`
                : permissionLabel(targetThread.permissionMode)}
            </p>
          {/if}
        </div>
      {/if}
    {/if}
    <Field label="Message to the agent" description={repeatReason}>
      <Textarea
        name="prompt"
        data-guide={!prompt.trim() ? "schedule-message" : undefined}
        rows={plan ? 6 : 3}
        autocomplete="off"
        bind:value={prompt}
        placeholder="Check the build and report anything that broke."
        data-autofocus={editing || template ? undefined : true}
        required
      />
    </Field>
    <Field label="Task name (optional)">
      <Input name="scheduleName" bind:value={name} maxlength={120} placeholder="Use the message as its name" />
    </Field>

    <fieldset class="grid min-w-0 grid-cols-1 gap-3" data-guide={kind === "once" ? "schedule-once" : "schedule-repeat"}>
      <legend class="sr-only">When</legend>
      <SegmentedChoice
        label="When"
        bind:value={kind}
        options={[
          { value: "once", label: "Once" },
          { value: "recurring", label: "Repeat" },
        ]}
        class="w-full [&>button]:flex-1 pointer-coarse:[&>button]:min-h-12"
      />

      {#if kind === "once"}
        <Field label="Run at" description="In your time zone ({ownZone}).">
          <Input type="datetime-local" name="runAt" bind:value={runAt} min={local(new Date())} required />
        </Field>
      {:else}
        <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="How often">
            <Select name="frequency" bind:value={frequency} options={frequencies} />
          </Field>
          {#if frequency === "hourly"}
            <Field label="At minute">
              <Input type="number" name="minute" min="0" max="59" bind:value={minute} />
            </Field>
          {:else if frequency === "custom"}
            <Field label="Cron expression" description="Leave at least 5 minutes between runs.">
              <Input
                name="cron"
                bind:value={customCron}
                placeholder="*/30 9-17 * * 1-5"
                autocomplete="off"
                spellcheck="false"
                class="font-mono"
              />
            </Field>
          {:else}
            <Field label="Time">
              <Input type="time" name="time" bind:value={time} required />
            </Field>
          {/if}
          {#if frequency === "weekly"}
            <Field label="Day of the week">
              <Select
                name="weekday"
                bind:value={weekday}
                options={weekdays.map((label, index) => ({ value: String(index), label }))}
              />
            </Field>
          {/if}
          <Field label="Time zone" class={frequency === "weekly" ? "" : "sm:col-span-2"}>
            <Select name="timezone" bind:value={timezone} options={zones.map((value) => ({ value, label: value }))} />
          </Field>
          <Field label="Ends">
            <Select
              name="ends"
              bind:value={ends}
              options={[
                { value: "never", label: "Never" },
                { value: "until", label: "On a date" },
                { value: "count", label: "After a number of runs" },
              ]}
            />
          </Field>
          {#if ends === "until"}
            <Field label="Last run before">
              <Input type="datetime-local" name="until" bind:value={until} min={local(new Date())} />
            </Field>
          {:else if ends === "count"}
            <Field
              label="Runs"
              description={editing?.runs
                ? `${editing.runs} runs already completed. This is the total limit.`
                : undefined}
            >
              <Input type="number" name="maxRuns" min={(editing?.runs ?? 0) + 1} bind:value={maxRuns} />
            </Field>
          {/if}
        </div>
        {#if cron}
          {@const summary = describeCron(cron)}
          {#if summary !== cron}
            <p class="text-sm/5 wrap-anywhere text-zinc-500 dark:text-zinc-400">{summary} in {timezone}.</p>
          {/if}
          <SchedulePreview {cron} {timezone} />
        {/if}
      {/if}
    </fieldset>

    {#if target === "new_thread" && kind === "recurring"}
      <Field label="While a previous run is working">
        <Select
          name="concurrency"
          bind:value={concurrency}
          options={[
            { value: "skip_if_running", label: "Skip the next run" },
            { value: "allow", label: "Start another thread" },
          ]}
        />
      </Field>
    {/if}
    <Field
      label="If a run is missed"
      description="After a gateway outage, or after 2 minutes without an eligible worker for a pool."
    >
      <Select
        name="missedPolicy"
        bind:value={missedPolicy}
        options={[
          { value: "run_once", label: "Run once when back" },
          { value: "skip", label: "Skip it" },
        ]}
      />
    </Field>

    {#if error}<Alert tone="error">{error}</Alert>{/if}
    <DialogActions>
      <Button onclick={() => (open = false)}>Cancel</Button>
      <Button
        type="submit"
        data-guide={error ? "schedule-error" : "schedule-save"}
        variant="primary"
        icon={editing ? "check" : template ? "document-duplicate" : "clock"}
        disabled={target === "new_thread" && Boolean(sandboxError)}
        loading={busy}>{editing ? "Save changes" : template ? "Duplicate task" : "Schedule"}</Button
      >
    </DialogActions>
  </form>
</Dialog>
