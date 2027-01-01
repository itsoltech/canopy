<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { permissionLabel, permissionLook, type PermissionDisplayMode } from "#lib/features/threads/labels.ts";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { effectiveEffort, type ModelOption } from "./catalog.ts";
  import EffortPicker from "./EffortPicker.svelte";
  import { useModelCatalog } from "./model-catalog.svelte.ts";
  import ModelEffortSection from "./ModelEffortSection.svelte";
  import ModelPicker from "./ModelPicker.svelte";
  import SpeedPicker from "./SpeedPicker.svelte";
  import { supportedServiceTier } from "./service-tier.ts";

  /**
   * Combine the turn controls in the composer, or show separate pills in settings. When a model changes,
   * reset unsupported effort and speed choices. Keep a custom model selectable and refresh the worker catalog.
   */
  let {
    options,
    modelOpen = $bindable(false),
    option = $bindable(),
    effort = $bindable(),
    serviceTier = $bindable(),
    inheritedServiceTier,
    showSpeed = false,
    inherited,
    automaticEffort = false,
    workerId,
    allowCustom = true,
    preferFavorites = false,
    adaptive = false,
    disabled = false,
    unified = false,
    advanced,
    permissions,
    permissionMode,
    after,
    class: className,
  }: {
    options: readonly ModelOption[];
    modelOpen?: boolean;
    option?: ModelOption | undefined;
    /** Chosen effort id; undefined = the default. */
    effort?: string | undefined;
    serviceTier?: string | undefined;
    inheritedServiceTier?: string | undefined;
    /** Enable only when the caller persists and sends the speed choice. */
    showSpeed?: boolean;
    /** Effort that applies when none is chosen (a thread's default). */
    inherited?: string | undefined;
    /** Unset effort picks a low supported level for habit checks. */
    automaticEffort?: boolean;
    /** Worker whose catalog the options come from. */
    workerId?: string | undefined;
    allowCustom?: boolean;
    /** Open on favorites when choosing the agent of a new thread. */
    preferFavorites?: boolean;
    /** Composer controls collapse their labels as their available width shrinks. */
    adaptive?: boolean;
    /** Disable model, effort and speed while leaving supplemental controls available. */
    disabled?: boolean;
    /** Put the model, effort, speed and permissions in one composer panel. */
    unified?: boolean;
    /** A separate disclosure for effort and speed, outside the model picker. */
    advanced?: Snippet<[Snippet]> | undefined;
    permissions?: Snippet | undefined;
    permissionMode?: PermissionDisplayMode | undefined;
    /** More pills in the same container (such as the advisor), so they collapse with these. */
    after?: Snippet;
    class?: ClassValue;
  } = $props();

  const models = useModelCatalog();
  let effortOpen = $state(false);

  const speedVisible = $derived(
    showSpeed &&
      option &&
      (option.serviceTiers.length > 0 || (option.provider !== "ACP" && (serviceTier || inheritedServiceTier))),
  );

  // Keep the model name beside the inline pickers before the toolbar wraps.
  const minimum = $derived.by(() => {
    if (unified) return after ? "min-w-21 pointer-coarse:min-w-24" : "min-w-0";

    return after && speedVisible
      ? "min-w-[min(100%,12rem)]"
      : after || speedVisible
        ? "min-w-[min(100%,10rem)]"
        : "min-w-[min(100%,8rem)]";
  });

  const effortId = $derived(effort ?? (option && effectiveEffort(option, inherited)));
  const effortLabel = $derived(option?.efforts.find((level) => level.id === effortId)?.label);

  const listed = $derived.by(() => {
    const current = option;

    return current && !options.some((o) => o.key === current.key) ? [...options, current] : options;
  });

  function select(next: ModelOption) {
    option = next;

    if (effort && !next.efforts.some((e) => e.id === effort)) effort = undefined;

    if (showSpeed) serviceTier = supportedServiceTier(next, serviceTier);
  }
</script>

<div
  class={[
    "flex items-center gap-1",
    advanced ? "min-w-[min(100%,8rem)]" : adaptive ? ["@container/model-controls", minimum] : "min-w-0",
    className,
  ]}
>
  <fieldset {disabled} class="contents">
    <span
      class={adaptive ? "justify-[inherit] @container/model-effort flex min-w-0 flex-1 items-center gap-1" : "contents"}
    >
      <span class={["flex min-w-0 shrink items-center", unified ? "max-w-60" : "max-w-48"]}>
        <ModelPicker
          bind:open={modelOpen}
          options={listed}
          value={option?.key}
          effort={unified && !advanced ? effortLabel : undefined}
          {unified}
          extra={unified && !advanced ? turnControls : undefined}
          summary={unified && permissionMode ? permissionSummary : undefined}
          summaryLabel={unified && permissionMode ? `Permissions: ${permissionLabel(permissionMode)}` : undefined}
          closeOnSelect={!unified || Boolean(advanced)}
          catalog={workerId ? models.of(workerId) : undefined}
          {allowCustom}
          {preferFavorites}
          {adaptive}
          notice={workerId ? models.errors.get(workerId) : undefined}
          refreshing={workerId ? models.refreshing.has(workerId) : false}
          onrefresh={workerId ? (target) => void models.refresh(workerId, target) : undefined}
          onselect={select}
          class="max-w-full"
        />
      </span>
      {#if !unified && option && option.efforts.length > 0}
        <span class={["flex shrink-0 items-center", adaptive && "max-w-[45%]"]}>
          <EffortPicker
            bind:open={effortOpen}
            bind:value={effort}
            {option}
            {inherited}
            automatic={automaticEffort}
            {adaptive}
            onmodel={() => (modelOpen = true)}
          />
        </span>
      {/if}
    </span>
    {#if !unified && speedVisible && option}
      <span class="flex shrink-0 items-center">
        <SpeedPicker bind:value={serviceTier} {option} inherited={inheritedServiceTier} {adaptive} />
      </span>
    {/if}
  </fieldset>
  {#if after}<span class={["flex min-w-0 shrink items-center", adaptive && "max-w-[40%]"]}>{@render after()}</span>{/if}
</div>
{@render advanced?.(turnControls)}

{#snippet permissionSummary()}
  {#if permissionMode}
    {@const look = permissionLook(permissionMode)}
    <span class="flex shrink-0" title={permissionLabel(permissionMode)}>
      <Icon name={look.icon} class={["size-3.5", look.iconClass]} />
    </span>
  {/if}
{/snippet}

{#snippet turnControls()}
  {#if option && option.efforts.length > 0}
    <ModelEffortSection {option} {inherited} automatic={automaticEffort} bind:value={effort} />
  {/if}
  {#if (speedVisible && option) || permissions}
    <div
      class={[
        "flex min-w-0 items-center justify-between gap-2 px-2.5 py-1.5",
        option?.efforts.length && !advanced && "border-t border-divider",
      ]}
    >
      {#if advanced}<span class="text-sm/5 font-medium text-ink">Execution speed</span>{/if}
      <div class="min-w-0">
        {#if speedVisible && option}
          <SpeedPicker bind:value={serviceTier} {option} inherited={inheritedServiceTier} compact />
        {/if}
      </div>
      {#if permissions}<div class="flex min-w-0 justify-end">{@render permissions()}</div>{/if}
    </div>
  {/if}
{/snippet}
