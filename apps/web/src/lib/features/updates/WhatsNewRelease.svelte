<script lang="ts">
  import type { VersionNotes } from "@canopy/domain/release/notes";
  import { uniqueEntries } from "@canopy/domain/release/note-range";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { expand } from "#lib/shared/ui/motion.ts";
  import WhatsNewEntries from "./WhatsNewEntries.svelte";
  import { countSummary, releaseDate } from "./whats-new-view.ts";

  /**
   * One release on the timeline rail. The rail is drawn above and below the node; segments inside
   * the update the user just received (`inUpdate`) are drawn stronger than older history.
   */
  let {
    release,
    open = $bindable(false),
    installed = false,
    previous = false,
    first = false,
    last = false,
    railAbove = false,
    railBelow = false,
    inUpdate = false,
  }: {
    release: VersionNotes;
    open?: boolean;
    installed?: boolean;
    previous?: boolean;
    first?: boolean;
    last?: boolean;
    /** The rail into this node from the newer release belongs to the update. */
    railAbove?: boolean;
    /** The rail from this node to the older release belongs to the update. */
    railBelow?: boolean;
    inUpdate?: boolean;
  } = $props();

  const entries = $derived(uniqueEntries([release]));
  const summary = $derived(countSummary(entries));
</script>

<li class="grid grid-cols-[1rem_minmax(0,1fr)] gap-x-3">
  <div aria-hidden="true" class="relative flex justify-center">
    {#if !first}<span
        class={["absolute top-0 h-3.5 w-px", railAbove ? "bg-zinc-950/60 dark:bg-white/60" : "bg-divider"]}
      ></span>{/if}
    {#if !last}<span
        class={["absolute top-3.5 bottom-0 w-px", railBelow ? "bg-zinc-950/60 dark:bg-white/60" : "bg-divider"]}
      ></span>{/if}
    <span
      class={[
        "relative mt-2.5 rounded-full",
        installed
          ? "size-3 bg-zinc-950 ring-4 ring-zinc-950/10 dark:bg-white dark:ring-white/15"
          : previous
            ? "size-2.5 bg-surface ring-2 ring-zinc-950/60 dark:ring-white/60"
            : inUpdate
              ? "size-2 bg-zinc-950/70 dark:bg-white/70"
              : "size-2 bg-surface ring-1 ring-zinc-400 dark:ring-zinc-600",
      ]}
    ></span>
  </div>
  <details bind:open class={["t-acc group/release min-w-0", !last && "pb-2"]}>
    <summary
      class="-mx-2 flex cursor-pointer list-none items-start gap-3 rounded-lg px-2 py-1.5 focus-ring select-none hover:bg-hover"
    >
      <span class="min-w-0 flex-1">
        <span class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span
            class={["break-anywhere text-base/6 sm:text-sm/6", installed || inUpdate ? "font-semibold" : "font-medium"]}
            >{release.version}</span
          >
          {#if installed}<Badge compact tone="emerald">Installed</Badge>{/if}
          {#if previous}<Badge compact>Previous</Badge>{/if}
        </span>
        <span class="block text-sm/5 text-muted tabular-nums sm:text-xs/5">
          {[releaseDate(release), summary].filter(Boolean).join(" · ")}
        </span>
      </span>
      <Icon name="chevron-down" class={["t-acc-chevron mt-1 fill-zinc-400 dark:fill-zinc-500", open && "rotate-180"]} />
    </summary>
    {#if open}
      <div transition:expand={{ instantReduced: true }}>
        <WhatsNewEntries {entries} compact class="pt-2 pb-3" />
      </div>
    {/if}
  </details>
</li>
