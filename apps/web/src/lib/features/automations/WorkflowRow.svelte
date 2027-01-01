<script lang="ts">
  import { timestampFromDate } from "@bufbuild/protobuf/wkt";
  import type { ui } from "@canopy/contracts";
  import { runStatus } from "@canopy/domain/automation-runs";
  import type { Trigger } from "@canopy/domain/automations";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { formatRelative, formatLocalDateTime } from "#lib/shared/format.ts";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import WorkflowSwitch from "./WorkflowSwitch.svelte";
  import { icons } from "@canopy/domain/automation-editor";
  import { stepSummary } from "./schedule.ts";

  let {
    item,
    startStep,
    busy,
    now,
    onedit,
    onduplicate,
    ontoggle,
    onconfirm,
    class: className,
  }: {
    item: ui.Automation;
    startStep: Trigger;
    busy: string;
    now: number;
    onedit: (runs: boolean) => void;
    onduplicate: () => void;
    ontoggle: () => void;
    onconfirm: (action: "Delete" | "Run") => void;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();
  const project = $derived("projectId" in startStep ? overview.project(startStep.projectId)?.name : "");
  const summary = $derived([stepSummary(startStep), project].filter(Boolean).join(" · "));
  const latest = $derived(item.runs[0]);

  function runTime(iso: string, at: number) {
    const date = new Date(iso);

    return at - date.getTime() < 86_400_000 ? formatRelative(timestampFromDate(date), at) : formatLocalDateTime(date);
  }
</script>

<li class={["flex items-center gap-2 px-3 sm:gap-3 sm:px-4", className]}>
  <button
    class="flex min-w-0 flex-1 items-center gap-3 rounded-md py-3 text-left focus-ring hover:text-brand-600 dark:hover:text-brand-400"
    disabled={!!busy}
    onclick={() => onedit(false)}
  >
    <Icon name={icons[startStep.kind]} class="shrink-0 max-sm:hidden" />
    <span class="grid min-w-0 flex-1 gap-0.5">
      <span class="line-clamp-2 text-sm font-medium wrap-anywhere sm:block sm:truncate" title={item.name}
        >{item.name}</span
      >
      <span
        class={[
          "text-sm text-muted",
          startStep.kind === "cron" ? "line-clamp-3 wrap-anywhere tabular-nums" : "truncate",
        ]}
        title={summary}>{summary}</span
      >
      {#if item.enabled && item.status}<span class="text-sm wrap-anywhere text-muted">{item.status}</span>{/if}
      {#if latest}
        <span
          class={[
            "text-xs wrap-anywhere",
            latest.status === "Failed" ? "text-rose-700 dark:text-rose-400" : "text-muted",
          ]}
        >
          Last run · {runStatus(latest)} · {runTime(latest.startedAt, now)}
        </span>
      {/if}
    </span>
  </button>
  <WorkflowSwitch
    class="text-muted"
    name={item.id}
    label={"Enable " + item.name}
    enabled={item.enabled}
    disabled={!!busy}
    onchange={ontoggle}
  />
  <DropdownMenu label="Workflow actions" placement="bottom-end" sheet class="w-48">
    {#snippet trigger(props)}
      <IconButton
        icon="ellipsis-horizontal"
        label={"Actions for " + item.name}
        disabled={!!busy}
        loading={busy === item.id}
        {...props}
      />
    {/snippet}
    <MenuItem icon="pencil-square" onselect={() => onedit(false)}>Edit workflow</MenuItem>
    <MenuItem icon="clock" onselect={() => onedit(true)}>View runs</MenuItem>
    {#if !("event" in startStep)}
      <MenuItem icon="play" disabled={!item.enabled} onselect={() => onconfirm("Run")}>Run now</MenuItem>
    {/if}
    <MenuItem icon="square-2-stack" onselect={onduplicate}>Duplicate workflow</MenuItem>
    <MenuItem danger icon="trash" onselect={() => onconfirm("Delete")}>Delete workflow</MenuItem>
  </DropdownMenu>
</li>
