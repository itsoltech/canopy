<script lang="ts">
  import type { ModelView } from "@canopy/domain/model-view";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { axes, distance, type Check } from "./drawing.ts";
  import type { Geometry } from "./geometry.ts";
  import type { Span } from "./measure.ts";

  let {
    model,
    plan,
    checks,
    spans,
    selected,
    onselect,
  }: {
    model: Geometry;
    plan: ModelView | undefined;
    checks: readonly Check[];
    spans: readonly (Span | undefined)[] | undefined;
    selected: number;
    onselect: (index: number) => void;
  } = $props();

  const unit = $derived(model.unit || plan?.unit || "mm");
  const tolerance = $derived(plan?.tolerance ?? 0.1);
  const comparing = $derived(checks.length > 0 || axes.some((axis) => plan?.expected?.[axis] !== undefined));
  const active = $derived(checks[selected]);

  function difference(delta: number) {
    // Don't report floating-point residue as extra printing precision.
    if (delta && Math.abs(delta) < 0.001 && tolerance >= 0.001) return "≈0";

    return (delta > 0 ? "+" : "") + distance(delta);
  }
</script>

{#snippet result(value: number | undefined, expected: number | undefined)}
  <td class="pr-1 font-medium">{value === undefined ? (spans ? "Unknown" : "…") : distance(value)}</td>
  <td class="pr-1 text-muted">{expected === undefined ? "—" : distance(expected)}</td>
  <td>
    {#if value !== undefined && expected !== undefined}
      {@const delta = value - expected}
      {@const pass = Math.abs(delta) <= tolerance}
      {@const status = pass ? "Within tolerance" : "Outside tolerance"}
      <span
        class={[
          "inline-flex items-center gap-1 align-middle font-medium",
          pass ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400",
        ]}
        title={status}
      >
        <span class="sr-only">{status}</span>
        {difference(delta)}
        <Icon name={pass ? "check-circle" : "exclamation-circle"} tone="inherit" class="size-4" />
      </span>
    {:else}—{/if}
  </td>
{/snippet}

<div
  class="shrink-0 border-t border-divider bg-surface px-3 py-2 text-sm text-ink tabular-nums sm:text-(length:--type-compact)"
>
  <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
    <span class="font-medium">Dimensions · {unit}{model.unit ? "" : plan?.unit ? " (agent)" : " (assumed)"}</span>
    {#if comparing}
      <span class="text-muted">Tolerance ±{distance(tolerance)} {unit}</span>
    {:else}
      <span>{model.dimensions.map((value, i) => axes[i]!.toUpperCase() + " " + distance(value)).join(" · ")}</span>
    {/if}
  </div>
  {#if comparing}
    <table class="mt-1 w-full table-fixed text-right wrap-anywhere">
      <thead class="text-muted">
        <tr>
          <th class="w-[30%] text-left font-normal">Feature</th>
          <th class="pr-1 font-normal">Mesh</th>
          <th class="pr-1 font-normal">Target</th>
          <th class="w-[27%] font-normal">Difference</th>
        </tr>
      </thead>
      <tbody class="divide-y divide-divider">
        {#each axes as axis, i}
          <tr>
            <th scope="row" class="py-1 text-left font-medium">{axis.toUpperCase()}</th>
            {@render result(model.dimensions[i], plan?.expected?.[axis])}
          </tr>
        {/each}
        {#each checks as check, i}
          {@const span = spans?.[i]}
          <tr class={selected === i ? "bg-sky-500/10" : ""}>
            <th scope="row" class="text-left font-medium">
              <button
                aria-label={`Show ${check.label}`}
                type="button"
                aria-pressed={selected === i}
                onclick={() => onselect(i)}
                class="w-full cursor-pointer rounded py-1 pr-1 text-left wrap-anywhere underline decoration-muted/60 underline-offset-2 focus-ring hover:decoration-current"
                >{check.label}</button
              >
            </th>
            {@render result(span && span.high - span.low, check.expected)}
          </tr>
        {/each}
      </tbody>
    </table>
    {#if checks.length && !active}
      <p class="mt-1 text-muted sm:text-xs">Select a feature to see its measurement.</p>
    {:else if active}
      <p class="mt-1 wrap-anywhere text-muted sm:text-xs">
        {active.axis.toUpperCase()} span at ({[active.x, active.y, active.z].map(distance).join(", ")}) {unit}.
        {#if spans && !spans[selected]}
          Could not find both surfaces. Ask the agent to check the point.{/if}
      </p>
    {/if}
  {/if}
</div>
