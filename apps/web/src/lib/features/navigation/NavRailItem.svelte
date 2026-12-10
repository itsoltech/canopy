<script lang="ts">
  import Icon from "#lib/shared/ui/Icon.svelte";
  import StatusDot from "#lib/shared/ui/StatusDot.svelte";
  import TouchTarget from "#lib/shared/ui/TouchTarget.svelte";
  import type { Tone } from "#lib/shared/ui/tone.ts";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import type { ViewStatus, ViewStatusTone } from "./view-status.ts";
  import type { ViewDefinition } from "./views.ts";

  /**
   * One view of the navigation rail: a link with its icon, a status dot that never changes the item's size, and one
   * label (with the status or "turned off") as tooltip and accessible name. `labelled`: a row with the view's name
   * beside the icon, for the drawer when the view has no sidebar. `current`: `page` on the view's own routes, `true`
   * for the remembered view on routes without one (Settings, plugins). A turned-off module keeps its place, muted, and
   * leads to the setting that turns it on.
   */
  let {
    definition,
    href,
    current,
    hotkey,
    disabled = false,
    labelled = false,
    status,
    onclick,
  }: {
    definition: ViewDefinition;
    href: string;
    current?: "page" | "true" | undefined;
    hotkey?: string | undefined;
    disabled?: boolean;
    labelled?: boolean;
    status?: ViewStatus | undefined;
    onclick?: ((event: MouseEvent) => void) | undefined;
  } = $props();

  const tones: Record<ViewStatusTone, Tone> = { working: "sky", unread: "violet", attention: "amber" };

  const label = $derived(
    disabled
      ? `${definition.label}, turned off`
      : status
        ? `${definition.label}, ${status.description}`
        : definition.label,
  );
</script>

<a
  {href}
  aria-label={label}
  aria-current={current}
  class={[
    "relative shrink-0 rounded-lg text-icon-muted focus-ring hover:bg-zinc-950/5 hover:text-icon-emphasis dark:hover:bg-white/5 desktop:cursor-default",
    labelled
      ? "flex h-10 w-full items-center gap-3 px-2.5 sm:h-9 pointer-coarse:min-h-12"
      : "grid size-9 place-items-center sm:size-[var(--navigation-control-size,2rem)]",
    current && "bg-zinc-950/5 text-icon-emphasis dark:bg-white/5",
    disabled && "opacity-50",
  ]}
  {onclick}
  {@attach tooltip(label, { placement: "right", hotkey })}
>
  <Icon name={definition.icon} />
  {#if labelled}
    <span class="min-w-0 flex-1 truncate text-base/6 text-ink sm:text-sm/6">{definition.label}</span>
  {/if}
  {#if status && !disabled}
    <span class={["pointer-events-none flex", labelled ? "shrink-0" : "absolute top-1 right-1"]}>
      <StatusDot tone={tones[status.tone]} active={status.tone === "working"} />
    </span>
  {/if}
  <TouchTarget />
</a>
