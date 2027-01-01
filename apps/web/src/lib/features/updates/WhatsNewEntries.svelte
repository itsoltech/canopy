<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import type { NoteEntry } from "@canopy/domain/release/notes";
  import { noteGroups } from "@canopy/domain/release/note-range";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";
  import { textTones } from "#lib/shared/ui/tone.ts";
  import { featureLink } from "./feature-links.ts";
  import { areaGroups, noteLooks } from "./whats-new-view.ts";
  import { whatsNew } from "./whats-new.svelte.ts";

  /**
   * Changes as a ledger: one section per kind, then one block per area (scope) with its changes on single rows.
   * The area column moves above its rows when the container is narrow (a phone sheet, a release in the timeline).
   */
  let {
    entries,
    compact = false,
    class: className,
  }: { entries: readonly NoteEntry[]; compact?: boolean; class?: ClassValue } = $props();

  const settings = useSettings();
  const capabilities = useGatewayCapabilities();

  function follow(event: MouseEvent) {
    if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) whatsNew.open = false;
  }
</script>

<div class={["@container grid min-w-0", compact ? "gap-4" : "gap-6", className]}>
  {#each noteGroups as group (group.type)}
    {@const items = entries.filter((entry) => entry.type === group.type)}
    {@const look = noteLooks[group.type]}
    {#if items.length}
      <section class="min-w-0">
        <h3 class="flex items-center gap-1.5 text-sm/6 font-semibold">
          <Icon name={look.icon} tone="inherit" size="sm" class={textTones[look.tone]} />
          {group.title}
          <span class="font-normal text-muted tabular-nums">{items.length}</span>
        </h3>
        <div class="mt-1.5 divide-y divide-zinc-950/5 dark:divide-white/5">
          {#each areaGroups(items) as area (area.area)}
            <div class="grid min-w-0 gap-x-4 py-1.5 @md:grid-cols-[7.5rem_minmax(0,1fr)] @md:items-baseline">
              <p
                class="truncate pt-1 text-sm/5 font-medium text-muted sm:text-xs/5 @md:pt-0 @md:font-normal"
                title={area.area || undefined}
              >
                {area.area || "Other"}
              </p>
              <ul role="list" class="grid min-w-0">
                {#each area.entries as entry (entry.pr ?? entry.summary)}
                  {@const link = featureLink(entry, settings.enabledModules, capabilities, settings.tipsEnabled)}
                  <li
                    class={[
                      "grid min-w-0 items-baseline gap-x-4 text-sm/6",
                      link && "@sm:grid-cols-[minmax(0,1fr)_auto]",
                    ]}
                  >
                    {@render row(entry)}
                    {#if link}
                      <TextLink
                        href={link.href}
                        class="justify-self-start py-1 whitespace-nowrap pointer-coarse:py-2.5"
                        aria-label={`${link.label} “${link.title}”`}
                        onclick={follow}>{link.label}</TextLink
                      >
                    {/if}
                  </li>
                {/each}
              </ul>
            </div>
          {/each}
        </div>
      </section>
    {/if}
  {/each}
  {#if !entries.length}<p class="text-base/6 text-pretty text-muted sm:text-sm/6">
      No changes listed for this version.
    </p>{/if}
</div>

{#snippet row(entry: NoteEntry)}
  {#if entry.url}
    <a
      href={entry.url}
      target="_blank"
      rel="noreferrer"
      class="group/row -mx-2 flex min-w-0 items-baseline gap-3 rounded-md px-2 py-1 focus-ring hover:bg-hover"
    >
      {@render content(entry)}
    </a>
  {:else}
    <div class="flex min-w-0 items-baseline gap-3 py-1">{@render content(entry)}</div>
  {/if}
{/snippet}

{#snippet content(entry: NoteEntry)}
  <span class="min-w-0 flex-1 text-base/6 text-pretty wrap-anywhere group-hover/row:underline sm:text-sm/6"
    >{entry.summary}</span
  >
  {#if entry.pr}<span class="shrink-0 text-sm/6 text-muted tabular-nums group-hover/row:text-ink sm:text-xs/6"
      >#{entry.pr}</span
    >{/if}
{/snippet}
