<script lang="ts">
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { formatLocalDateTime } from "#lib/shared/format.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Calendar from "#lib/shared/ui/Calendar.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import PickerTrigger from "#lib/shared/ui/PickerTrigger.svelte";
  import Popover from "#lib/shared/ui/Popover.svelte";
  import StepperButtons from "#lib/shared/ui/StepperButtons.svelte";
  import { stepTime, dateTimeError, localValue, parseDateTime, userTimeZone } from "#lib/shared/ui/date-time.ts";

  let {
    since,
    saved,
    disabled,
    onchange,
    class: className,
  }: {
    since: number | undefined;
    saved: number | undefined;
    disabled: boolean;
    onchange: (since?: number) => void;
    class?: ClassValue;
  } = $props();

  const id = $props.id();
  const zone = userTimeZone();
  let open = $state(false);
  let day = $state("");
  let time = $state("");
  let latest = $state("");
  const clock = $derived(/^\d{4}$/.test(time) ? time.slice(0, 2) + ":" + time.slice(2) : time);
  const draft = $derived(`${day}T${clock}`);
  const earliest = localValue(new Date(0));
  const error = $derived(dateTimeError(draft, "datetime-local", earliest, latest, zone));

  $effect(() => {
    if (!open) return;
    latest = localValue(new Date());
    const initial = localValue(new Date(untrack(() => since) ?? Date.now() - 86_400_000));
    day = initial.slice(0, 10);
    time = initial.slice(11);
  });

  function select(value?: number) {
    open = false;
    onchange(value);
  }

  function apply() {
    const date = parseDateTime(draft, zone);

    if (date && !error) select(date.getTime());
  }
</script>

<div class={["flex min-w-0 items-center gap-2 text-base sm:text-sm", className]}>
  <label for={id} class="shrink-0 font-medium">Since</label>
  <div class="min-w-0 flex-1">
    <Popover
      bind:open
      sheet
      label="Choose a start time"
      maxHeight="min(var(--float-available-height,40rem),40rem)"
      class="w-88 max-w-[calc(100vw-1rem)]"
    >
      {#snippet trigger(props)}
        <PickerTrigger
          {...props}
          {id}
          aria-haspopup="dialog"
          {disabled}
          icon="calendar-days"
          text={since === undefined ? "Last 24 hours" : formatLocalDateTime(new Date(since))}
        />
      {/snippet}
      <div class="grid gap-3 p-3">
        <div class="flex flex-wrap gap-2">
          {#if saved !== undefined}
            <Button size="sm" onclick={() => select(saved)}>Use saved time</Button>
          {/if}
          <Button size="sm" onclick={() => select()}>Show last 24 hours</Button>
        </div>
        <Calendar
          value={day}
          min={earliest.slice(0, 10)}
          max={latest.slice(0, 10)}
          onchange={(value) => (day = value)}
        />
        <Field label="Time (HH:MM)" description={zone} {error}>
          <div class="flex items-center gap-3">
            <Input
              name="time"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              bind:value={time}
              onkeydown={(event) => {
                if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                  event.preventDefault();
                  time = stepTime(clock, event.key === "ArrowUp" ? 1 : -1);
                }
                if (event.key === "Enter") apply();
              }}
            />
            <StepperButtons
              label="time by 15 minutes"
              decrease={() => (time = stepTime(clock, -15))}
              increase={() => (time = stepTime(clock, 15))}
            />
          </div>
        </Field>
        <div class="flex justify-end gap-2 border-t border-divider pt-3">
          <Button size="sm" onclick={() => (open = false)}>Cancel</Button>
          <Button size="sm" variant="primary" disabled={Boolean(error)} onclick={apply}>Apply</Button>
        </div>
      </div>
    </Popover>
  </div>
</div>
