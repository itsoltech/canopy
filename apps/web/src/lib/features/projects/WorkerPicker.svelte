<script lang="ts">
  import { projectHref } from "#lib/features/projects/project-list.ts";
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { workerChoices } from "@canopy/domain/worker-choices";
  import { workerPresence } from "#lib/features/computers/computers.ts";
  import RequestDialog from "#lib/features/workers/pools/RequestDialog.svelte";
  import { supportsPools } from "#lib/features/workers/pools/pools.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import PickerRow from "#lib/shared/ui/PickerRow.svelte";
  import PillButton from "#lib/shared/ui/PillButton.svelte";
  import SearchPicker from "#lib/shared/ui/SearchPicker.svelte";
  import StatusDot from "#lib/shared/ui/StatusDot.svelte";
  import HintIcon from "#lib/shared/ui/HintIcon.svelte";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";

  /** Worker's computer and workspace determine the thread's single home. */
  let {
    project,
    value,
    onselect,
    onfreeze,
    locked,
    class: className,
    warning,
  }: {
    project: ui.Project;
    value: string | undefined;
    onselect: (workspace: ui.Workspace, includeChanges?: boolean) => void;
    onfreeze: () => void;
    locked: boolean;
    class?: ClassValue;
    warning?: string | undefined;
  } = $props();

  const overview = useOverview();
  const capabilities = useGatewayCapabilities();
  let open = $state(false);
  let requesting = $state(false);
  const onDemand = $derived(project.kind === "project" && !project.nodeId && supportsPools(capabilities?.methods));
  const computerOf = (worker: ui.Worker) => overview.machine(worker.nodeId) ?? "This computer";
  const presence = (worker: ui.Worker) => workerPresence(worker, overview.computer(worker.nodeId));
  const away = (worker: ui.Worker) => presence(worker).reason;
  const online = (worker: ui.Worker) => presence(worker).online;
  const status = (worker: ui.Worker) => presence(worker).status;

  const available = $derived(
    workerChoices(
      overview.workers
        // Until the capabilities load, a linked computer's worker stays listed (only a desktop gateway has them).
        .filter((worker) => !worker.nodeId || !capabilities?.methods || capabilities.linkedComputers),
      (worker) => ({ ...presence(worker), computer: computerOf(worker) }),
    )
      .map((choice) => ({
        ...choice,
        workspace:
          project.workspaces.find((ws) => ws.workerId === choice.worker.id && ws.id === value) ??
          project.workspaces.find((ws) => ws.workerId === choice.worker.id),
      }))
      .filter((choice) => project.kind === "scratch" || choice.workspace),
  );

  const selected = $derived(available.find((choice) => choice.workspace?.id === value));

  const reason = $derived(
    warning ??
      (selected &&
        (away(selected.worker) ??
          (!selected.worker.online
            ? `“${selected.worker.name}” is offline. Reconnect or choose another computer.`
            : undefined))),
  );
</script>

<div class={["flex min-w-0 items-center", className]}>
  <SearchPicker
    bind:open
    footer={onDemand ? request : undefined}
    label="Choose a computer"
    searchLabel="Search computers"
    placeholder="Search computers"
    items={available}
    key={(choice) => choice.worker.id}
    text={(choice) => `${choice.worker.name} ${computerOf(choice.worker)}`}
    disabled={(choice) => !choice.workspace || !choice.online}
    value={selected?.worker.id}
    onselect={(choice) => choice.workspace && onselect(choice.workspace)}
    link={{
      href: project.kind === "scratch" ? "/settings/workers" : `${projectHref(project.id)}#workspaces`,
      label: project.kind === "scratch" ? "Open settings" : "Manage workspaces",
    }}
  >
    {#snippet trigger(props)}
      <PillButton
        {...props}
        class="min-w-0 flex-1 pl-1.5"
        aria-label={selected
          ? `Computer: ${selected.worker.name}, ${selected.computer}, ${selected.status}`
          : "Choose a computer"}
        title={selected ? `Computer: ${selected.worker.name} (${selected.computer}, ${selected.status})` : undefined}
      >
        <Icon name="computer-desktop" class="size-3.5" />
        {#if selected}
          <span class="min-w-0 flex-1 truncate text-zinc-800 dark:text-zinc-200">{selected.worker.name}</span>
          {#if !online(selected.worker)}<StatusDot tone="neutral" /><span class="shrink-0 @max-[34rem]/context:sr-only"
              >{status(selected.worker)}</span
            >{/if}
        {:else}
          <span class="truncate">{available.length === 0 ? "No computer" : "Choose a computer"}</span>
        {/if}
      </PillButton>
    {/snippet}
    {#snippet option(choice, state)}
      <PickerRow
        title={choice.worker.name}
        suffix={choice.duplicate ? choice.computer : undefined}
        detail={!choice.workspace
          ? "Set a private directory on this computer."
          : (away(choice.worker) ?? (!choice.online ? "Reconnect this computer to use it." : undefined))}
        status={status(choice.worker)}
        selected={state.selected}
      >
        {#snippet leading()}<StatusDot tone={online(choice.worker) ? "emerald" : "neutral"} />{/snippet}
      </PickerRow>
    {/snippet}
    {#snippet empty(query)}
      {#if query}No computers match “{query}”.
      {:else if project.kind === "scratch"}Connect a computer first.
      {:else if project.workspaces.length}Reconnect a computer with “{project.name}”.
      {:else}Add a directory for “{project.name}” in project settings.{/if}
    {/snippet}
  </SearchPicker>
  {#if reason}<HintIcon label="Computer needs attention" text={reason} warning />{/if}
</div>

{#snippet request()}
  <Button
    icon="bolt"
    variant="ghost"
    disabled={locked}
    class="w-full"
    onclick={() => {
      open = false;
      onfreeze();
      requesting = true;
    }}
  >
    Request a worker on demand
  </Button>
{/snippet}

{#if requesting && onDemand}
  {#key [project.id, capabilities?.clientPreferencesScope].join("/")}
    <RequestDialog {project} selected={value} {onselect} onexited={() => (requesting = false)} />
  {/key}
{/if}
