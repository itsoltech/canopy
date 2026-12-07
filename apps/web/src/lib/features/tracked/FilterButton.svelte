<script lang="ts">
  import type { HTMLButtonAttributes } from "svelte/elements";
  import { defaultButtonSize, iconButtonClasses } from "#lib/shared/ui/button.ts";
  import { useDensity } from "#lib/shared/ui/density.ts";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { pop } from "#lib/shared/ui/motion.ts";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import TouchTarget from "#lib/shared/ui/TouchTarget.svelte";
  import { filterButtonLabel } from "./filter-model.ts";

  /**
   * The funnel that opens a list's filter menu. With filters on it shows how many as a number, and says so in its
   * name and tooltip (`Filter pull requests (2 filters on)`); the tint is only a second cue. Spread a menu's trigger
   * props on it.
   */
  type Props = Omit<HTMLButtonAttributes, "class" | "children" | "aria-label"> & {
    /** What the menu filters (`Filter pull requests`). */
    label: string;
    /** Filter dimensions that differ from their defaults. */
    count?: number;
  };

  let { label, count = 0, type = "button", ...rest }: Props = $props();

  const density = useDensity();
  const name = $derived(filterButtonLabel(label, count));
</script>

<button
  {type}
  {...rest}
  aria-label={name}
  class={[iconButtonClasses("ghost", defaultButtonSize(density), density), count > 0 && "bg-brand-500/10"]}
  {@attach tooltip(name)}
>
  <Icon name="funnel" />
  {#if count > 0}
    <span
      aria-hidden="true"
      class="pointer-events-none absolute top-0 right-0 grid h-3 min-w-3 place-items-center rounded-full bg-action px-0.5 text-[0.5625rem]/none font-semibold text-on-accent tabular-nums"
      transition:pop>{count > 99 ? "99+" : count}</span
    >
  {/if}
  <TouchTarget />
</button>
