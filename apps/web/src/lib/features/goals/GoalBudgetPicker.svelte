<script lang="ts">
  import { formatCount } from "#lib/shared/format.ts";
  import FieldError from "#lib/shared/ui/FieldError.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import { BUDGET_PRESETS } from "./goals.ts";

  /**
   * Codex's token budget as one tap (no limit or a preset) or any whole number under "Custom" (goals.ts
   * `budgetTokens` reads the choice). The owner keeps the state, so a closed popover keeps it too.
   */
  let {
    choice = $bindable("none"),
    custom = $bindable(null),
    invalid = false,
  }: { choice?: string; custom?: number | null; invalid?: boolean } = $props();

  const options = [
    { value: "none", label: "No limit" },
    ...BUDGET_PRESETS.map((preset) => ({ value: String(preset), label: formatCount(preset) })),
    { value: "custom", label: "Custom" },
  ];
</script>

<div class="grid gap-2">
  <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
    <span class="text-base/6 font-medium text-ink sm:text-sm/6">Token budget</span>
    <SegmentedChoice label="Token budget" bind:value={choice} {options} />
  </div>
  {#if choice === "custom"}
    <div {@attach (node) => node.querySelector("input")?.focus()}>
      <Input
        name="tokenBudget"
        type="number"
        inputmode="numeric"
        min="0"
        step="100000"
        placeholder="Tokens"
        aria-label="Token budget"
        aria-invalid={invalid || undefined}
        steppers={false}
        bind:value={custom}
      />
    </div>
    <FieldError message={invalid ? "Enter a whole number of tokens." : undefined} />
  {/if}
</div>
