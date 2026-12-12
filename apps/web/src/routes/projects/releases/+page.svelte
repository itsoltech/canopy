<script lang="ts">
  import { onMount } from "svelte";
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import ModulePage from "#lib/features/navigation/ModulePage.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { ReleaseBoard } from "#lib/features/release-plans/board.svelte.ts";
  import ConditionRow from "#lib/features/release-plans/ConditionRow.svelte";
  import ReleaseDialog from "#lib/features/release-plans/ReleaseDialog.svelte";
  import { formatLocalDateTime } from "#lib/shared/format.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import ProgressBar from "#lib/shared/ui/ProgressBar.svelte";
  import SearchPicker from "#lib/shared/ui/SearchPicker.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";

  const board = new ReleaseBoard();
  const overview = useOverview();
  const plan = $derived(board.plan);
  const entries = $derived(board.data?.entries ?? []);
  const total = $derived(plan?.conditions.length ?? 0);

  onMount(() => board.connect(overview));
</script>

{#snippet createRelease(primary: boolean)}
  <Button
    size="sm"
    variant={primary ? "primary" : "secondary"}
    disabled={board.saving}
    onclick={() => board.open({ kind: "create" })}>Create release</Button
  >
{/snippet}

<ModulePage title="Projects" pageTitle={["Projects", "Releases", plan?.name]}>
  {#snippet crumbs()}<Crumb href="/projects">Projects</Crumb><Crumb>Releases</Crumb>{/snippet}
  {#snippet actions()}
    <IconButton
      icon="arrow-path"
      label="Refresh releases"
      disabled={board.saving || board.loading}
      spin={board.loading}
      onclick={() => void board.load()}
    />
    {#if plan}
      <div class="hidden sm:block">{@render createRelease(false)}</div>
      <div class="sm:hidden">
        <IconButton
          icon="plus"
          label="Create release"
          disabled={board.saving}
          onclick={() => board.open({ kind: "create" })}
        />
      </div>
    {/if}
  {/snippet}

  {#if board.error}
    <Alert tone="error"
      >{board.error}
      {#snippet actions()}<Button size="sm" onclick={() => void board.load()}>Refresh</Button>{/snippet}
    </Alert>
  {/if}

  {#if plan}
    <div class="grid min-w-0 grid-cols-1 gap-3">
      <div class="flex items-start gap-2">
        <h1 class="min-w-0 flex-1 text-2xl font-semibold wrap-anywhere text-zinc-950 dark:text-white">
          {#if entries.length > 1}
            <SearchPicker
              label="Choose a release"
              placeholder="Search releases"
              items={entries}
              key={(p) => p.id}
              text={(p) => p.name}
              value={plan.id}
              onselect={(p) => void board.load(p.id)}
            >
              {#snippet trigger(props)}
                <button
                  type="button"
                  class="flex max-w-full items-center gap-2 rounded-md text-left focus-ring hover:underline"
                  disabled={board.saving}
                  {...props}
                >
                  <span class="min-w-0 wrap-anywhere">{plan.name}</span><Icon name="chevron-up-down" />
                </button>
              {/snippet}
            </SearchPicker>
          {:else}{plan.name}{/if}
        </h1>
        <DropdownMenu label="Release actions" placement="bottom-end" sheet>
          {#snippet trigger(props)}<IconButton
              {...props}
              icon="ellipsis-horizontal"
              label="Release actions"
              disabled={board.saving}
            />{/snippet}
          {#if !plan.confirmed}<MenuItem icon="pencil-square" onselect={() => board.open({ kind: "rename", plan })}
              >Rename release</MenuItem
            >{/if}
          <MenuItem icon="trash" danger onselect={() => board.open({ kind: "delete", plan })}>Delete release</MenuItem>
        </DropdownMenu>
      </div>
      {#if total}
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="grid min-w-0 grow basis-52 gap-2">
            <div role="status" class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <p class="font-medium tabular-nums">{plan.readyCount} of {total} ready</p>
              {#if plan.confirmed}
                <p class="text-emerald-800 dark:text-emerald-300">
                  You confirmed readiness on {formatLocalDateTime(new Date(Number(plan.confirmedMs)))}.
                </p>
              {:else if plan.canConfirm}
                <p class="text-zinc-500">Awaiting confirmation</p>
              {/if}
            </div>
            <ProgressBar value={(100 * plan.readyCount) / total} label="Release readiness" />
          </div>
          {#if plan.confirmed}
            <Button disabled={board.saving} onclick={() => void board.change({ case: "reopen", value: {} }, plan)}
              >Reopen release</Button
            >
          {:else}
            <Button
              variant={plan.canConfirm ? "primary" : "secondary"}
              disabled={!plan.canConfirm || board.saving}
              onclick={() => board.open({ kind: "confirm", plan })}
            >
              Confirm readiness
            </Button>
          {/if}
        </div>
      {/if}
    </div>
    {#if total}
      <SettingsGroup title="Conditions">
        {#snippet actions()}
          {#if !plan.confirmed}<Button
              size="sm"
              disabled={board.saving}
              onclick={() => board.open({ kind: "edit", plan })}>Add condition</Button
            >{/if}
        {/snippet}
        {#each plan.conditions as condition (condition.id)}
          <ConditionRow {board} {plan} {condition} />
        {/each}
      </SettingsGroup>
    {:else}
      <EmptyState
        title="No conditions yet"
        description="Link each condition to a thread. Review the latest answer before using it as evidence."
      >
        {#snippet action()}<Button variant="primary" onclick={() => board.open({ kind: "edit", plan })}
            >Add condition</Button
          >{/snippet}
      </EmptyState>
    {/if}
  {:else if board.data}
    <EmptyState
      title="No releases yet"
      description="Check answers from several projects before you confirm readiness. Canopy doesn’t publish anything."
    >
      {#snippet action()}{@render createRelease(true)}{/snippet}
    </EmptyState>
  {:else if !board.error}
    <p role="status" class="text-zinc-500">Loading releases…</p>
  {/if}
  {#if board.dialog}<ReleaseDialog {board} action={board.dialog} />{/if}
</ModulePage>
