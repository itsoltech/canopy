<script lang="ts">
  import { tick, type Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import type { UsageSummaryNote, UsageSummaryRow } from "@canopy/domain/usage-summary";
  import SidebarFooterPopover from "#lib/features/navigation/SidebarFooterPopover.svelte";
  import type { FooterPopover } from "#lib/features/navigation/footer-popovers.svelte.ts";
  import { focusables, type Placement } from "#lib/shared/ui/floating.ts";
  import { longPress } from "#lib/shared/ui/long-press.ts";
  import IconButtonLink from "#lib/shared/ui/IconButtonLink.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";
  import UsageSummaryRowView from "./UsageSummaryRow.svelte";

  const limitsHref = "/settings/providers#topic-limits";

  let {
    panel,
    placement,
    label,
    providerName,
    rows,
    notes = [],
    hiddenLimits,
    mark,
    class: className,
  }: {
    panel: FooterPopover;
    placement: Placement;
    label: string;
    providerName?: string;
    rows: readonly UsageSummaryRow[];
    notes?: readonly UsageSummaryNote[];
    hiddenLimits: boolean;
    mark: Snippet;
    class?: ClassValue;
  } = $props();

  let content = $state<HTMLDivElement>();

  async function openPreview(event: KeyboardEvent) {
    if (event.key !== "ArrowDown") return;
    event.preventDefault();
    panel.setOpen(true);
    await tick();

    if (content) (focusables(content)[0] ?? content).focus();
  }
</script>

<SidebarFooterPopover
  {panel}
  label={providerName ? `${providerName} limits` : "Provider limits"}
  {placement}
  class={className}
  panelClass="w-[min(21rem,calc(100vw-1rem))]"
>
  {#snippet trigger(props)}
    <a
      {...props}
      href={providerName ? limitsHref : "/settings/providers"}
      aria-label={label}
      aria-haspopup="dialog"
      aria-expanded={panel.isOpen()}
      aria-keyshortcuts="ArrowDown"
      onkeydown={openPreview}
      {@attach longPress(() => panel.setOpen(true))}
      class="grid size-9 place-items-center rounded-lg focus-ring hover:bg-zinc-950/5 sm:size-8 dark:hover:bg-white/5 desktop:cursor-default"
    >
      {@render mark()}
    </a>
  {/snippet}
  <div class="grid gap-3 p-3">
    <div class="flex items-center justify-between gap-2">
      <h2 class="text-sm font-medium text-zinc-500 sm:text-xs dark:text-zinc-400">Provider limits</h2>
      <IconButtonLink href={limitsHref} icon="cog-6-tooth" size="xs" label="Configure limits" onclick={panel.close} />
    </div>
    <div
      bind:this={content}
      tabindex="-1"
      class="-mx-1 -mb-1 grid max-h-[min(24rem,50dvh)] min-w-0 scroll-py-1 gap-3 overflow-y-auto overscroll-contain px-1 pb-1"
    >
      {#if rows.length}
        <ul role="list" class="grid min-w-0 gap-3">
          {#each rows as row (row.provider)}<UsageSummaryRowView {row} />{/each}
        </ul>
      {:else if hiddenLimits}
        <p class="text-sm/5 text-pretty text-zinc-500 sm:text-xs/5 dark:text-zinc-400">
          All reported limits are hidden.
          <TextLink href={limitsHref} onclick={panel.close}>Choose limits</TextLink>
        </p>
      {:else if !notes.length}
        <p class="text-sm/5 text-zinc-500 sm:text-xs/5 dark:text-zinc-400">No limits reported yet.</p>
      {/if}
      {#each notes as note (note.proxyId)}
        <p
          role={note.checking ? "status" : undefined}
          class="text-sm/5 text-pretty text-zinc-500 sm:text-xs/5 dark:text-zinc-400"
        >
          {note.text}
          {#if !note.checking}<TextLink href={`/settings/proxies#proxy-${note.proxyId}`} onclick={panel.close}
              >Check proxy settings</TextLink
            >{/if}
        </p>
      {/each}
    </div>
  </div>
</SidebarFooterPopover>
