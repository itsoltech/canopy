<script lang="ts">
  import timeZones from "@canopy/ui/timezones";
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import SchedulePreview from "#lib/features/schedules/SchedulePreview.svelte";
  import { userTimeZone } from "#lib/shared/ui/date-time.ts";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import PickerTrigger from "#lib/shared/ui/PickerTrigger.svelte";
  import SearchPicker from "#lib/shared/ui/SearchPicker.svelte";
  import { getEditor } from "../canvas.svelte.ts";
  import { frequencies, presetCron, readPreset, type Frequency, type Preset } from "#lib/features/schedules/presets.ts";
  import { weekdays } from "#lib/features/schedules/schedules.ts";
  import type { Schedule } from "../schedule.ts";
  import ChoiceField from "./ChoiceField.svelte";

  let {
    step,
    onchange,
    class: className,
  }: { step: Schedule; onchange: (next: Schedule) => void; class?: ClassValue } = $props();

  const days = weekdays.map((label, index) => ({ label, value: String(index) }));

  const minutes = Array.from({ length: 60 }, (_, index) => {
    const value = String(index).padStart(2, "0");

    return { label: value, value };
  });

  const zoneId = $props.id();
  const localZone = userTimeZone();
  const zones = $derived([...new Set([localZone, step.timezone, ...timeZones])]);
  const { schedule } = getEditor().canvas;

  // Keep the text editor open even if the expression matches a preset while typing.
  let preset = $state.raw(untrack(() => readPreset(step.cron)));

  function apply(next: Preset) {
    preset = next;
    const cron = presetCron(next, step.cron);

    if (cron !== step.cron) onchange({ ...step, cron });
  }

  function repeat(frequency: Frequency) {
    if (frequency === "custom") {
      preset = undefined;

      if (schedule.custom !== undefined) {
        onchange({ ...step, cron: schedule.custom });
        delete schedule.custom;
      }

      return;
    }

    const current = preset ?? readPreset(step.cron);

    if (!current) schedule.custom = step.cron;
    apply({ time: current?.time || "09:00", weekday: current?.weekday ?? "1", frequency });
  }
</script>

<div class={["@container grid min-w-0 grid-cols-1 gap-3", className]}>
  <div class="grid min-w-0 grid-cols-1 gap-3 @min-[18rem]:grid-cols-[minmax(0,1fr)_7.5rem]">
    <ChoiceField
      label="Repeat"
      options={frequencies}
      value={preset?.frequency ?? "custom"}
      class={[!preset && "col-span-full"]}
      onchange={repeat}
    />
    {#if preset}
      {@const current = preset}
      {#if current.frequency === "hourly"}
        <ChoiceField
          label="At minute"
          value={current.time.slice(3)}
          options={minutes}
          onchange={(minute) => apply({ ...current, time: current.time.slice(0, 3) + minute })}
        />
      {:else}
        <Field label="Time" class="min-w-0">
          <Input
            type="time"
            name="time"
            required
            value={current.time}
            onchange={(event) => apply({ ...current, time: event.currentTarget.value })}
          />
        </Field>
      {/if}
      {#if current.frequency === "weekly"}
        <ChoiceField
          label="Day of the week"
          options={days}
          value={current.weekday}
          class="col-span-full"
          onchange={(weekday) => apply({ ...current, weekday })}
        />
      {/if}
    {:else}
      <Field
        class="col-span-full min-w-0"
        label="Cron expression"
        description="Use minute, hour, day of month, month and day of week. Leave at least 5 minutes between runs."
      >
        <Input
          name="cron"
          value={step.cron}
          maxlength={256}
          autocomplete="off"
          spellcheck={false}
          class="font-mono"
          oninput={(event) => onchange({ ...step, cron: event.currentTarget.value })}
        />
      </Field>
    {/if}
  </div>
  <div class="grid min-w-0 gap-1.5">
    <label for={zoneId} class="text-base/6 font-medium sm:text-sm/6">Time zone</label>
    <SearchPicker
      label="Choose a time zone"
      searchLabel="Search time zones"
      virtual
      items={zones}
      key={(zone) => zone}
      text={(zone) => zone}
      value={step.timezone}
      onselect={(timezone) => onchange({ ...step, timezone })}
    >
      {#snippet trigger(props)}
        <PickerTrigger {...props} id={zoneId} text={step.timezone} title={step.timezone} icon="chevron-up-down" />
      {/snippet}
    </SearchPicker>
  </div>
  {#if step.cron.trim()}
    <SchedulePreview cron={step.cron} timezone={step.timezone} />
  {/if}
</div>
