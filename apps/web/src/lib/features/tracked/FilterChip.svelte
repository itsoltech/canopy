<script lang="ts">
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import TouchTarget from "#lib/shared/ui/TouchTarget.svelte";

  /**
   * A chip of the filter strip. A quick chip toggles one filter and says so with `aria-pressed` and an inverted
   * fill: a change of contrast, not of hue. A removable chip names a filter set in the menu; pressing it removes
   * that filter. Chips are one line high and never wrap; a long name is cut and shown whole in the tooltip.
   */
  let {
    label,
    "data-guide": guide,
    pressed,
    removable = false,
    hint,
    onpress,
  }: {
    label: string;
    "data-guide"?: string | undefined;
    /** A quick chip's state; leave it out for a removable chip. */
    pressed?: boolean | undefined;
    removable?: boolean;
    /** Extra context for the tooltip (`Pull requests you created`). */
    hint?: string | undefined;
    onpress: () => void;
  } = $props();
</script>

<button
  type="button"
  aria-pressed={removable ? undefined : (pressed ?? false)}
  aria-label={removable ? `Remove filter: ${label}` : undefined}
  data-guide={guide}
  data-filter-chip={removable ? "removable" : "quick"}
  onclick={onpress}
  class={[
    "relative flex h-8 shrink-0 items-center gap-1 rounded-full border border-transparent text-sm/5 font-medium whitespace-nowrap ring-1 transition-colors duration-(--duration-quick) ease-smooth-out ring-inset focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none sm:h-6 sm:text-xs/5",
    removable ? "pr-1.5 pl-2.5" : "px-2.5",
    pressed
      ? "bg-zinc-950 text-white ring-zinc-950 dark:bg-white dark:text-zinc-950 dark:ring-white forced-colors:bg-[Highlight] forced-colors:text-[HighlightText]"
      : removable
        ? "bg-zinc-950/5 text-zinc-700 ring-zinc-950/10 hover:bg-zinc-950/10 hover:text-ink dark:bg-white/10 dark:text-zinc-200 dark:ring-white/10 dark:hover:bg-white/15"
        : "text-zinc-600 ring-zinc-950/10 hover:bg-hover hover:text-ink dark:text-zinc-300 dark:ring-white/10",
  ]}
  {@attach tooltip(removable ? `Remove filter: ${label}` : hint)}
>
  {#if removable}
    <span class="max-w-32 truncate">{label}</span>
    <Icon name="x-mark" size="xs" tone="inherit" class="opacity-70" />
  {:else}{label}{/if}
  <TouchTarget size="sm" />
</button>
