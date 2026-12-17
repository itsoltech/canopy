<script lang="ts">
  import type { Timestamp } from "@bufbuild/protobuf/wkt";
  import { formatDateTime } from "#lib/shared/format.ts";
  import type { bots } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";

  let {
    routine,
    busy = false,
    disabled = false,
    onhistory,
    ontoggle,
    ondelete,
    class: className,
  }: {
    routine: bots.BotRoutine;
    busy?: boolean;
    disabled?: boolean;
    onhistory?: ((target: HTMLButtonElement) => void) | undefined;
    ontoggle: (enabled: boolean) => void;
    ondelete: () => void;
    class?: ClassValue;
  } = $props();

  const date = (at: Timestamp) => formatDateTime(at, routine.timezone);

  const next = $derived(
    !routine.enabled
      ? "Paused"
      : routine.nextRunAt
        ? `Next run ${date(routine.nextRunAt)} · ${routine.timezone}`
        : routine.scheduleText,
  );

  let checked = $state(false);

  // Restore the server's value after a failed request as well as after SSE confirms a change.
  $effect(() => {
    if (!busy) checked = routine.enabled;
  });
</script>

<li class={["grid gap-1 py-3 wrap-anywhere first:pt-0 last:pb-0", className]} aria-busy={busy || undefined}>
  <div class="flex items-start gap-3">
    <div class="grid min-w-0 flex-1">
      <h4 class="font-medium text-pretty text-zinc-900 dark:text-zinc-100">{routine.title}</h4>
      {#if !onhistory}<p class="text-pretty text-muted">{routine.scheduleText}</p>{/if}
    </div>
    <div class="flex shrink-0 items-center gap-1 pt-0.5">
      <Switch
        bind:checked
        name={`routine-${routine.id}`}
        label={`${routine.enabled ? "Pause" : "Activate"} ${routine.title}`}
        disabled={busy || disabled}
        onchange={ontoggle}
      />
      <DropdownMenu label={`Actions for ${routine.title}`} placement="bottom-end">
        {#snippet trigger(props)}<IconButton
            icon="ellipsis-horizontal"
            size="sm"
            label={`Actions for ${routine.title}`}
            disabled={busy || disabled}
            {...props}
          />{/snippet}
        <MenuItem icon="trash" onselect={ondelete}>Delete routine…</MenuItem>
      </DropdownMenu>
    </div>
  </div>
  {#if onhistory}
    <p class="text-sm/5 text-muted tabular-nums sm:text-xs/5" {@attach tooltip(routine.scheduleText)}>
      {routine.enabled ? next : `Paused · ${routine.scheduleText}`}
    </p>
    <div class="flex items-center justify-between gap-2">
      <p class="min-w-0 text-sm/5 text-muted sm:text-xs/5">
        {routine.lastOutcome || (routine.lastRunAt ? `Last run ${date(routine.lastRunAt)}` : "No runs yet")}
      </p>
      <Button
        variant="text"
        size="sm"
        aria-label={`View history for ${routine.title}`}
        onclick={(e) => onhistory?.(e.currentTarget)}>View history</Button
      >
    </div>
  {:else}
    <div class="grid gap-0.5 text-zinc-500 dark:text-zinc-400">
      <p class="text-sm/5 tabular-nums sm:text-xs/5">{next}</p>
      {#if routine.lastRunAt}<p class="text-sm/5 tabular-nums sm:text-xs/5">
          Last run {date(routine.lastRunAt)} · {routine.lastOutcome.toLowerCase() || "completed"}
        </p>{/if}
    </div>
  {/if}
</li>
