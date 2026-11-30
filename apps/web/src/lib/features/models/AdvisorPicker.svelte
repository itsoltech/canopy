<script lang="ts">
  import { advisorCopy } from "@canopy/ui/advisor";
  import type { AdvisorConfig, ui } from "@canopy/contracts";
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import PickerTrigger from "#lib/shared/ui/PickerTrigger.svelte";
  import PillButton from "#lib/shared/ui/PillButton.svelte";
  import AdvisorReview from "./AdvisorReview.svelte";
  import { advisorConfig, advisorName, advisorOff, advisorOn, advisorOptionOf, advisorOptions } from "./advisor.ts";
  import { compactModelName } from "@canopy/domain/model-name";
  import type { ModelOption } from "./catalog.ts";
  import { useModelCatalog } from "./model-catalog.svelte.ts";
  import ModelPicker from "./ModelPicker.svelte";

  /**
   * The advisor: off or a model of an eligible provider, chosen in the shared model picker. `value` undefined =
   * inherit `inherited` when `inheritLabel` is given (a project's defaults, a new thread), else off. The composer
   * `pill` names the advisor in a few characters and carries the automatic review switch under its list; the `field`
   * of a dialog or Settings leaves that switch to its caller (`AdvisorReview`).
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
    details?: Snippet;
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

  const listed = $derived.by(() => {
    const eligible = advisorOptions(options);

    return own && !eligible.some((o) => o.key === own.key) ? [...eligible, own] : eligible;
  });

  const name = $derived(advisorName(effective, option));

  const advisorLabel = $derived(
    `Advisor: ${name || "off"}${advisorOn(effective) && effective.automaticReview ? ", reviews plans and changes automatically" : ""}`,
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

{#snippet extra()}
  <div class="grid gap-2">
    {#if advisorOn(effective)}
      <AdvisorReview
        disabled={disabled || readonly}
        checked={effective.automaticReview}
        onchange={(automaticReview) => onchange(advisorConfig(option, automaticReview))}
      />
    {/if}
    {@render details?.()}
  </div>
{/snippet}

<ModelPicker
  bind:open
  extra={variant === "pill" && (advisorOn(effective) || details) ? extra : undefined}
  closeOnSelect={variant !== "pill"}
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
  onrefresh={workerId ? () => void models.refresh(workerId) : undefined}
  onchoice={(key) => onchange(key === "inherit" ? undefined : advisorOff())}
  onselect={(next) => onchange(advisorConfig(next, effective?.automaticReview ?? false))}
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
