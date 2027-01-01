<script lang="ts">
  import type { ResearchRun, ResearchTrial } from "@canopy/domain/autoresearch";
  import { metricSeries } from "@canopy/ui/autoresearch-explorer";
  import { metricNames, originName, outcome, missedLimit, score } from "@canopy/ui/autoresearch";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import TrendRange from "./TrendRange.svelte";
  import SearchPicker from "#lib/shared/ui/SearchPicker.svelte";
  import PickerTrigger from "#lib/shared/ui/PickerTrigger.svelte";
  import Select from "#lib/shared/ui/Select.svelte";

  let {
    run,
    current,
    metric = $bindable(),
    choose,
    class: className,
  }: {
    run: ResearchRun;
    current: ResearchTrial;
    metric: string;
    choose: (index: number) => void;
    class?: ClassValue;
  } = $props();

  const uid = $props.id();
  const names = $derived(metricNames(run));
  const first = $derived(run.trials[0]?.index ?? 0);
  const last = $derived(run.trials.at(-1)?.index ?? 0);
  let range = $state.raw<{ from: number; to: number }>();
  const from = $derived(range?.from ?? first);
  const to = $derived(range?.to ?? last);
  const span = $derived(to - from + 1);
  let width = $state(0);
  const limit = $derived(Math.min(140, Math.max(20, Math.floor(width / 5))));
  const series = $derived(metricSeries(run.trials, metric, { from, to, limit, selected: current.index }));
  const low = $derived(series.low ?? 0);
  const high = $derived(series.high ?? 0);
  const scale = $derived(Math.max(Math.abs(high), Math.abs(low)) || 1);
  let hover = $state<number>();

  function show(start: number, count: number) {
    const left = Math.max(first, Math.min(last - count + 1, start));
    range = count > last - first ? undefined : { from: left, to: left + count - 1 };
    hover = undefined;
  }

  function zoom(factor: number) {
    const center = current.index >= from && current.index <= to ? current.index : (from + to) / 2;
    const count = Math.max(3, Math.ceil(span * factor));
    show(Math.round(center - (count - 1) / 2), count);
  }

  function y(value: number) {
    // Normalize first so even opposite signs near the limits of a double have a finite range.
    return high === low ? 50 : 12 + (76 * (high / scale - value / scale)) / (high / scale - low / scale);
  }

  function tick(value: number) {
    return value.toLocaleString(undefined, {
      maximumSignificantDigits: 4,
      notation: Math.abs(value) >= 1e5 || (value && Math.abs(value) < 0.001) ? "scientific" : "standard",
    });
  }

  function position(id: number) {
    return (100 * (id - from + 0.5)) / span;
  }

  const points = $derived(
    series.points.map(({ trial, index, value, breakBefore }, i) => {
      const missed = missedLimit(run.config, trial);
      const description = [originName(run, index), score(value), missed || outcome(run, trial).label].join(" · ");
      const left = series.points[i - 1];
      const right = series.points[i + 1];
      const x = position(index);

      return {
        index,
        value,
        description,
        excluded: !!missed,
        breakBefore,
        x,
        start: left ? (position(left.index) + x) / 2 : 0,
        end: right ? (position(right.index) + x) / 2 : 100,
      };
    }),
  );

  const selected = $derived(points.findIndex((point) => point.index === current.index));
  const preview = $derived(hover !== undefined && points[hover] ? hover : selected);

  const path = $derived(
    points
      .map(({ value, x, breakBefore }) =>
        value === undefined ? "" : `${breakBefore ? "M" : "L"}${x * 10},${y(value)}`,
      )
      .join(" "),
  );

  const sparse = $derived(span <= Math.max(8, width / 18));

  function move(event: KeyboardEvent & { currentTarget: HTMLButtonElement }, index: number) {
    const next = new Map([
      ["ArrowRight", index + 1],
      ["ArrowLeft", index - 1],
      ["Home", 0],
      ["End", points.length - 1],
    ]).get(event.key);

    if (next === undefined) return;
    event.preventDefault();
    event.currentTarget.parentElement?.querySelectorAll("button")[next]?.focus();
  }
</script>

<figure class={["grid min-w-0 grid-cols-1 gap-1 text-xs/5 tabular-nums", className]}>
  <figcaption class="flex flex-wrap items-center justify-between gap-x-3">
    <div class="flex max-w-full min-w-0 items-center gap-1">
      {#if names.length > 40}
        <SearchPicker
          virtual
          label="Metric by round"
          placeholder="Search metrics"
          items={names}
          text={(name) => name}
          key={(name) => name}
          value={metric}
          onselect={(name) => (metric = name)}
        >
          {#snippet trigger(props)}
            <div class="max-w-40 min-w-0 [&_button]:max-w-full">
              <PickerTrigger {...props} inline text={metric} aria-label="Metric by round" icon="chevron-down" />
            </div>
          {/snippet}
        </SearchPicker>
      {:else if names.length > 1}
        <Select
          inline
          name="trendMetric"
          class="max-w-40 [&_button]:max-w-full"
          aria-label="Metric by round"
          options={names.map((name) => ({ label: name, value: name }))}
          bind:value={metric}
        />
      {:else}
        <span class="truncate font-medium">{metric}</span>
      {/if}
      <span class="shrink-0 text-muted">by round</span>
    </div>
    <p class="max-w-full min-w-0 truncate" title={points[preview]?.description}>
      {points[preview]?.description ?? "Select a point"}
    </p>
  </figcaption>
  <div class="grid min-w-0 grid-cols-[auto_1fr] gap-1">
    <div class="flex h-24 flex-col justify-between text-right text-muted" aria-hidden="true">
      {#if series.high === undefined}
        <span>—</span>
      {:else if low === high}
        <span class="my-auto">{tick(high)}</span>
      {:else}
        <span>{tick(high)}</span>
        <span>{tick(low)}</span>
      {/if}
    </div>
    <div class="relative min-w-0" bind:clientWidth={width}>
      <svg
        class="pointer-events-none absolute inset-x-0 top-0 h-24 w-full text-accent"
        aria-hidden="true"
        viewBox="0 0 1000 100"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id={uid} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stop-color="currentColor" stop-opacity="0.14" />
            <stop offset="1" stop-color="currentColor" stop-opacity="0.01" />
          </linearGradient>
        </defs>
        {#each [12, 50, 88] as row}
          <line
            x1="0"
            x2="1000"
            y1={row}
            y2={row}
            class="stroke-divider"
            stroke-dasharray="4 4"
            vector-effect="non-scaling-stroke"
          />
        {/each}
        {#if path && points.length > 1 && points.every((p, i) => p.value !== undefined && (!i || !p.breakBefore))}
          <path d={`${path} L${points.at(-1)!.x * 10},100 L${points[0]!.x * 10},100 Z`} fill="url(#{uid})" />
        {/if}
        <path
          d={path}
          fill="none"
          stroke="currentColor"
          stroke-width={sparse ? 2 : 1.5}
          vector-effect="non-scaling-stroke"
        />
      </svg>
      {#if series.high === undefined}
        <p class="absolute inset-0 grid place-items-center text-muted">No values in this range</p>
      {/if}
      <div role="group" aria-label={`Compare ${metric} by round`} class="relative h-24">
        {#each points as point, i (point.index)}
          <button
            type="button"
            style:left={`${point.start}%`}
            style:width={`${point.end - point.start}%`}
            class={[
              "absolute inset-y-0 min-w-0 cursor-pointer rounded-sm text-muted focus-ring",
              i === preview && "z-1",
            ]}
            tabindex={Math.max(0, selected) === i ? 0 : -1}
            aria-label={point.description}
            aria-pressed={selected === i}
            onfocus={() => (hover = i)}
            onblur={() => (hover = undefined)}
            onpointerenter={() => (hover = i)}
            onpointerleave={() => (hover = undefined)}
            onclick={() => choose(point.index)}
            onkeydown={(event) => move(event, i)}
          >
            <span
              class="absolute inset-y-0"
              style:left={`${((point.x - point.start) / (point.end - point.start)) * 100}%`}
            >
              {#if i === preview}<span class="absolute inset-y-0 border-l border-dashed border-accent/40"></span>{/if}
              {#if point.value !== undefined}
                <span
                  style:top={`${y(point.value)}%`}
                  class={[
                    "absolute -translate-x-1/2 -translate-y-1/2",
                    sparse || i === preview || i === selected ? "size-2.5 border-2" : "size-1 border",
                    point.excluded ? "rotate-45 border-amber-700 dark:border-amber-400" : "rounded-full border-accent",
                    selected === i ? (point.excluded ? "bg-amber-500" : "bg-accent") : "bg-surface",
                    i === preview && "ring-4 ring-accent/15",
                  ]}
                ></span>
              {/if}
              {#if span <= 9 && to < 100}
                <span class={["absolute top-full -translate-x-1/2", i === selected && "font-medium text-accent"]}
                  >{point.index}</span
                >
              {/if}
            </span>
          </button>
        {/each}
      </div>
      <div class="flex h-5 justify-between text-muted" aria-hidden="true">
        {#if span > 9 || to >= 100}
          <span>{from.toLocaleString()}</span>
          {#if series.count > points.length}<span>{points.length} of {series.count.toLocaleString()} points</span>{/if}
          {#if to !== from}<span>{to.toLocaleString()}</span>{/if}
        {/if}
      </div>
    </div>
  </div>
  {#if last - first > 8}
    <div class="flex flex-wrap items-center justify-between gap-1">
      <div class="flex items-center gap-0.5">
        <IconButton
          size="sm"
          label="Show earlier rounds"
          icon="chevron-left"
          disabled={from === first}
          onclick={() => show(from - span, span)}
        />
        <IconButton size="sm" label="Zoom out on chart" icon="minus" disabled={!range} onclick={() => zoom(2)} />
        <IconButton size="sm" label="Zoom in on chart" icon="plus" disabled={span <= 3} onclick={() => zoom(0.5)} />
        <IconButton
          size="sm"
          label="Show later rounds"
          icon="chevron-right"
          disabled={to === last}
          onclick={() => show(from + span, span)}
        />
      </div>
      <div class="flex flex-wrap items-center gap-1">
        {#if selected < 0}
          <Button size="sm" variant="ghost" onclick={() => show(current.index - Math.floor(span / 2), span)}
            >Show #{current.index}</Button
          >
        {/if}
        <TrendRange {first} {last} {from} {to} {show} />
        <Button size="sm" variant="ghost" disabled={!range} onclick={() => (range = undefined)}>Show all</Button>
        {#if last - first >= 50}<Button size="sm" variant="ghost" onclick={() => show(last - 49, 50)}
            >Show last 50</Button
          >{/if}
      </div>
    </div>
  {/if}
</figure>
