<script lang="ts">
  import { advisorCopy } from "@canopy/ui/advisor";
  import type { AdvisorConfig, ui } from "@canopy/contracts";
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import PickerTrigger from "#lib/shared/ui/PickerTrigger.svelte";
  import PillButton from "#lib/shared/ui/PillButton.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import AdvisorReview from "./AdvisorReview.svelte";
  import {
    advisorConfig,
    advisorEfforts,
    advisorName,
    advisorOff,
    advisorOn,
    advisorOptionOf,
    advisorOptions,
  } from "./advisor.ts";
  import { compactModelName } from "@canopy/domain/model-name";
  import { effortLevel, type ModelOption } from "./catalog.ts";
  import { useModelCatalog } from "./model-catalog.svelte.ts";
  import ModelPicker from "./ModelPicker.svelte";

  /**
   * The advisor: off or a model of an eligible provider, chosen in the shared model picker. `value` undefined =
   * inherit `inherited` when `inheritLabel` is given (a project's defaults, a new thread), else off. The composer
   * `pill` names the advisor in a few characters. Both variants show reasoning effort for models that offer it.
   * The `field` of a dialog or Settings leaves the review switches to its caller (`AdvisorReview`).
   */
  let {
    options,
    value,
    inherited,
    inheritLabel,
    variant = "field",
    workerId,
    worker,
    adaptive = false,
    disabled = false,
    readonly = false,
    open = $bindable(false),
    details,
    feedback,
    id,
    label,
    onchange,
    class: className,
  }: {
    options: readonly ModelOption[];
    value: AdvisorConfig | undefined;
    inherited?: AdvisorConfig | undefined;
    /** Offer "Use my default (…)" with this name for an inheriting value. */
    inheritLabel?: string | undefined;
    variant?: "pill" | "field";
    /** Worker whose list the picker refreshes. */
    workerId?: string | undefined;
    worker?: ui.Worker | undefined;
    adaptive?: boolean;
    disabled?: boolean;
    /** Leave the trigger usable so the thread's consultation details stay accessible. */
    readonly?: boolean;
    open?: boolean;
    details?: Snippet | undefined;
    feedback?: Snippet | undefined;
    id?: string | undefined;
    /** Accessible name of the field trigger where no visible label names it ("Advisor model"). */
    label?: string | undefined;
    /** Undefined = inherit. */
    onchange: (next: AdvisorConfig | undefined) => void;
    class?: ClassValue;
  } = $props();

  const models = useModelCatalog();
  const catalog = $derived(workerId ? models.of(workerId) : undefined);
  const effective = $derived(value ?? inherited);
  const option = $derived(advisorOptionOf(effective, options, worker, catalog));
  const own = $derived(value ? option : undefined);
  const efforts = $derived(advisorEfforts(option));

  const effortOptions = $derived.by(() => {
    const saved = effective?.effort;

    return [
      { value: "", label: "Default" },
      ...efforts.map(({ id, label }) => ({ value: id, label })),
      ...(saved && !efforts.some(({ id }) => id === saved)
        ? [{ value: saved, label: effortLevel(saved).label, disabled: true }]
        : []),
    ];
  });

  const showEffort = $derived(effortOptions.length > 1);

  const listed = $derived.by(() => {
    const eligible = advisorOptions(options);

    return own && !eligible.some((o) => o.key === own.key) ? [...eligible, own] : eligible;
  });

  const name = $derived(advisorName(effective, option));

  const advisorLabel = $derived(
    [
      `Advisor: ${name || "off"}`,
      effective?.automaticReview && "reviews plans and changes",
      effective?.reviewFinalAnswer && "reviews final answers",
    ]
      .filter(Boolean)
      .join(", "),
  );

  // The default's own name, also while this value overrides it.
  const inheritedName = $derived(advisorName(inherited, advisorOptionOf(inherited, options, worker, catalog)));

  const inheriting = $derived(!!inheritLabel && !value);
  const text = $derived(inheriting ? `${inheritLabel} (${name || advisorCopy.off})` : name || advisorCopy.off);

  const choices = $derived([
    ...(inheritLabel ? [{ key: "inherit", label: inheritLabel, detail: inheritedName || advisorCopy.off }] : []),
    { key: "off", label: advisorCopy.off, detail: advisorCopy.offDetail },
  ]);

  const choice = $derived(inheriting ? "inherit" : !advisorOn(value) ? "off" : undefined);
</script>

{#snippet effort()}
  {#if showEffort && advisorOn(effective)}
    {@const advisor = effective}
    <div class="flex min-w-0 items-center justify-between gap-2">
      <div class="min-w-0 text-base/6 font-medium text-ink sm:text-sm/5">Reasoning effort</div>
      <Select
        aria-label="Advisor reasoning effort"
        class="w-28 max-w-1/2 shrink-0"
        disabled={disabled || readonly}
        options={effortOptions}
        placeholder="Default"
        value={advisor.effort}
        onchange={(effort) => onchange({ ...advisor, effort })}
      />
    </div>
  {/if}
{/snippet}

{#snippet settings()}
  <div class="grid min-w-0 gap-3">
    {#if advisorOn(effective)}
      <TruncatedText {text} class="text-sm/5 text-zinc-500 sm:text-xs/4 dark:text-zinc-400" />
      {@render effort()}
      <AdvisorReview compact disabled={disabled || readonly} advisor={effective} {onchange} />
    {:else}
      <p class="text-base/6 text-ink sm:text-sm/5">Choose an advisor model to configure reviews.</p>
    {/if}
    {@render details?.()}
  </div>
{/snippet}

<ModelPicker
  bind:open
  extra={variant === "field" && showEffort ? effort : undefined}
  settings={variant === "pill" ? settings : undefined}
  {feedback}
  closeOnSelect={false}
  closeOnChoice={!details}
  selectionDisabled={disabled || readonly}
  label={advisorCopy.pick}
  options={listed}
  value={own?.key}
  {catalog}
  {choices}
  {choice}
  {adaptive}
  allowCustom={false}
  notice={workerId ? models.errors.get(workerId) : undefined}
  refreshing={workerId ? models.refreshing.has(workerId) : false}
  onrefresh={workerId ? (target) => void models.refresh(workerId, target) : undefined}
  onchoice={(key) => onchange(key === "inherit" ? undefined : advisorOff())}
  onselect={(next) => {
    onchange(advisorConfig(next, effective));

    if (variant === "field" && !advisorEfforts(next).length) open = false;
  }}
>
  {#snippet trigger(props)}
    {#if variant === "pill"}
      <PillButton
        {...props}
        {disabled}
        class={["pl-1.5", className]}
        chevronClass={adaptive ? "@max-[16rem]/model-controls:hidden" : undefined}
        aria-label={advisorLabel}
        title={advisorOn(effective) ? advisorLabel : undefined}
      >
        <Icon
          name="chat-bubble-left-right"
          class={[
            "size-3.5",
            advisorOn(effective) ? "text-brand-600 dark:text-brand-400" : "fill-zinc-400 dark:fill-zinc-500",
          ]}
        />
        <span class={["truncate", adaptive && "@max-[22rem]/model-controls:hidden"]}
          >{advisorOn(effective) ? compactModelName(name) : "Advisor off"}</span
        >
      </PillButton>
    {:else}
      <PickerTrigger
        {...props}
        {id}
        {disabled}
        {text}
        aria-label={label ? `${label}: ${text}` : undefined}
        icon="chevron-up-down"
        class={["w-full", className]}
      />
    {/if}
  {/snippet}
</ModelPicker>
