<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Slider from "#lib/shared/ui/Slider.svelte";
  import { effectiveEffort, type ModelOption } from "./catalog.ts";

  let {
    option,
    inherited,
    automatic = false,
    value = $bindable(),
    class: className,
  }: {
    option: ModelOption;
    inherited?: string | undefined;
    automatic?: boolean;
    value?: string | undefined;
    class?: ClassValue;
  } = $props();

  const steps = $derived(option.efforts.map((step) => ({ value: step.id, label: step.label })));
  const current = $derived(value ?? effectiveEffort(option, inherited));
  const unsetLabel = $derived(automatic ? "Auto" : "Default");
  let section = $state<HTMLElement>();

  function reset() {
    value = undefined;
    section?.querySelector<HTMLElement>("[role=slider]")?.focus();
  }
</script>

<section bind:this={section} class={["grid gap-1.5 px-3 pt-1.5 pb-2.5", className]} aria-label="Reasoning effort">
  <div class="flex items-center justify-between gap-2">
    <span class="min-w-0 text-sm/5 font-medium text-ink">Reasoning effort</span>
    <div class="flex shrink-0 items-center gap-1">
      {#if !value}<span class="text-xs/4 text-muted">{unsetLabel}</span>{/if}
      <IconButton
        icon="arrow-uturn-left"
        size="sm"
        label={`Reset reasoning effort to ${unsetLabel.toLowerCase()}`}
        disabled={!value}
        onclick={reset}
      />
    </div>
  </div>
  <Slider
    {steps}
    {unsetLabel}
    variant="pill"
    showLabels
    label="Reasoning effort"
    value={current}
    onchange={(next) => (value = next)}
  />
</section>
