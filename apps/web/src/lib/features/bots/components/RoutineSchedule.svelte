<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import timeZones from "@canopy/ui/timezones";
  import TaskMark from "#lib/features/threads/tasks/TaskMark.svelte";
  import type { RoutineTiming } from "../routine-request.ts";
  import { previewSchedule } from "#lib/features/schedules/api.ts";
  import { formatLocalDateTime } from "#lib/shared/format.ts";
  import { userTimeZone } from "#lib/shared/ui/date-time.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import { timestampDate } from "@bufbuild/protobuf/wkt";

  let {
    schedule = $bindable(),
    disabled,
    class: className,
  }: {
    schedule?: RoutineTiming | undefined;
    disabled: boolean;
    class?: ClassValue;
  } = $props();

  const zones = [...new Set([userTimeZone(), "UTC", ...timeZones])].map((value) => ({ value, label: value }));
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  let frequency = $state("daily");
  let time = $state("09:00");
  let weekday = $state("1");
  let timezone = $state(userTimeZone());
  let error = $state(false);
  let refresh = $state(0);

  const cron = $derived.by(() => {
    const [hour, minute] = time.split(":").map(Number);
    const day = frequency === "weekly" ? weekday : frequency === "weekdays" ? "1-5" : "*";

    return `${minute} ${hour} * * ${day}`;
  });

  $effect(() => {
    void refresh;
    const expression = cron;
    const zone = timezone;
    let active = true;
    error = false;
    schedule = undefined;

    let timer = setTimeout(async () => {
      try {
        const [run] = (await previewSchedule(expression, zone)).nextRuns;

        if (!active) return;
        const next = run && timestampDate(run).getTime();

        if (!next || next <= Date.now()) {
          error = true;

          return;
        }

        schedule = { cron: expression, timezone: zone, next };
        timer = setTimeout(() => refresh++, next - Date.now());
      } catch {
        if (active) error = true;
      }
    }, 250);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  });
</script>

<div class={["grid min-w-0 grid-cols-2 gap-3", className]}>
  <Field label="Repeat">
    <Select
      name="frequency"
      bind:value={frequency}
      {disabled}
      options={[
        { value: "daily", label: "Every day" },
        { value: "weekdays", label: "Weekdays" },
        { value: "weekly", label: "Every week" },
      ]}
    />
  </Field>
  <Field label="Time">
    <Input name="time" type="time" bind:value={time} {disabled} required />
  </Field>
  {#if frequency === "weekly"}
    <Field label="Day" class="max-sm:col-span-2">
      <Select
        name="weekday"
        bind:value={weekday}
        {disabled}
        options={days.map((label, index) => ({ value: String(index), label }))}
      />
    </Field>
  {/if}
  <Field label="Time zone" class={frequency === "weekly" ? "max-sm:col-span-2" : "col-span-2"}>
    <Select name="timezone" bind:value={timezone} options={zones} {disabled} />
  </Field>
  <div role="status" class="col-span-2 text-muted tabular-nums">
    {#if error}
      Couldn’t check the next run. <Button variant="text" size="sm" onclick={() => refresh++}>Try again</Button>
    {:else}
      <div class="flex items-start gap-2">
        <span class="flex h-lh items-center" aria-hidden="true">
          <TaskMark status={schedule ? "completed" : "in_progress"} live />
        </span>
        <p>
          {#if schedule}Next run {formatLocalDateTime(new Date(schedule.next), schedule.timezone)} · {schedule.timezone}{:else}Checking
            next run…{/if}
        </p>
      </div>
    {/if}
  </div>
</div>
