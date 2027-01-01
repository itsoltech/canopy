<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import type { IconName } from "#lib/shared/ui/icons.ts";
  import StatusDot from "#lib/shared/ui/StatusDot.svelte";
  import TouchTarget from "#lib/shared/ui/TouchTarget.svelte";
  import type { Tone } from "#lib/shared/ui/tone.ts";
  import { tooltip, type TooltipOptions } from "#lib/shared/ui/tooltip.ts";
  import type { FooterTriggerProps } from "./SidebarFooterPopover.svelte";
  import type { ViewStatus, ViewStatusTone } from "./view-status.ts";

  /**
   * Links and actions keep their element and focus when the rail changes width. A turned-off view
   * stays a link to Settings, and a live marker always comes with a description.
   */
  let {
    icon,
    title,
    action,
    href,
    current,
    disabled = false,
    labelled = false,
    status,
    tooltipOptions,
    trigger,
    onclick,
    class: className,
    ...button
  }: {
    icon: IconName;
    title: string;
    action?: string;
    href?: string;
    current?: "page" | "true" | undefined;
    disabled?: boolean;
    labelled?: boolean;
    status?: ViewStatus | undefined;
    tooltipOptions: TooltipOptions;
    trigger?: FooterTriggerProps;
    onclick?: ((event: MouseEvent) => void) | undefined;
    "aria-expanded"?: boolean;
    "aria-controls"?: string;
    class?: ClassValue;
  } = $props();

  const tones: Record<ViewStatusTone, Tone> = { working: "sky", unread: "violet", attention: "amber" };
  const name = $derived(action ?? title);
  const label = $derived(disabled ? `${name}, turned off` : status ? `${name}, ${status.description}` : name);

  const classes = $derived([
    "relative shrink-0 rounded-lg text-icon-muted focus-ring hover:bg-zinc-950/5 hover:text-icon-emphasis dark:hover:bg-white/5 desktop:cursor-default",
    labelled
      ? "flex h-10 w-full items-center gap-2.5 px-2 text-left text-base/6 sm:h-[var(--rail-row-height,2.25rem)] sm:text-sm/6 pointer-coarse:min-h-12"
      : "grid size-9 place-items-center sm:size-[var(--navigation-control-size,2rem)]",
    current && "bg-zinc-950/5 text-icon-emphasis dark:bg-white/5",
    disabled && "opacity-50",
    className,
  ]);
</script>

{#snippet content()}
  <Icon name={icon} />
  {#if labelled}
    <span class="t-rise min-w-0 flex-1 truncate text-ink">{title}</span>
  {/if}
  {#if status && !disabled}
    <span class={["pointer-events-none flex", labelled ? "shrink-0" : "absolute top-1 right-1"]}>
      <StatusDot tone={tones[status.tone]} active={status.tone === "working"} />
    </span>
  {/if}
  <TouchTarget />
{/snippet}

{#if href}
  <a
    {href}
    aria-label={label}
    aria-current={current}
    class={classes}
    {onclick}
    {@attach tooltip(label, tooltipOptions)}
  >
    {@render content()}
  </a>
{:else}
  <button
    type="button"
    {...button}
    {...trigger}
    aria-label={label}
    class={classes}
    {onclick}
    {@attach tooltip(label, tooltipOptions)}
  >
    {@render content()}
  </button>
{/if}
