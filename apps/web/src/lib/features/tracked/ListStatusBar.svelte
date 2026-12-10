<script lang="ts">
  import { timestampFromMs } from "@bufbuild/protobuf/wkt";
  import { formatAge } from "@canopy/domain/format";
  import type { ClassValue } from "svelte/elements";
  import { subscribeTime } from "#lib/shared/ticker.ts";
  import AnimatedNumber from "#lib/shared/ui/AnimatedNumber.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import type { IconName } from "#lib/shared/ui/icons.ts";
  import { rise } from "#lib/shared/ui/motion.ts";
  import PillButton from "#lib/shared/ui/PillButton.svelte";
  import Popover from "#lib/shared/ui/Popover.svelte";
  import SwapText from "#lib/shared/ui/SwapText.svelte";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import type { FeedFreshness } from "./feed-schedule.ts";
  import ListStatusPanel from "./ListStatusPanel.svelte";
  import { SEVERITY_TEXT } from "./source-copy.ts";
  import { noticeSummary, type NoticeGroup, type NoticeHandlers, type NoticeSeverity } from "./source-groups.ts";

  /**
   * The bar pinned under a tracked list. Its start says how fresh the list is (`Loading pull requests…`, `Syncing…`,
   * `Updated 2m ago`) in a box as wide as its widest text. Its end holds a pill, only while sources or computers
   * could not be read in full: an icon and words for the most urgent group, opening a panel with every group and
   * its action. Beside the pill a narrow bar shortens the freshness (`2m ago`), and a narrower one leaves it to the
   * panel. The bar keeps its height with or without the pill, and it is a sibling of the list, never over it. With
   * nothing to say (a first read that failed) it marks itself empty and the pane leaves it out.
   */
  let {
    items,
    loading,
    syncing,
    manual = false,
    failed = false,
    freshness,
    groups,
    handlers,
    open = $bindable(false),
    class: className,
  }: {
    /** What the list holds, in the plural (`pull requests`). */
    items: string;
    /** The first page is being read and no rows show yet. */
    loading: boolean;
    /** A read runs while rows show. */
    syncing: boolean;
    /** The running read was started by the owner: its end is announced. */
    manual?: boolean;
    /** The last read failed. */
    failed?: boolean;
    freshness: FeedFreshness;
    groups: readonly NoticeGroup[];
    handlers: NoticeHandlers;
    /** The panel; a group heading or an empty list opens it too. */
    open?: boolean;
    class?: ClassValue;
  } = $props();

  /** `Syncing…` shows only for a read that takes this long (ms): a quick one changes nothing. */
  const SYNC_AFTER_MS = 400;

  const looks: Record<NoticeSeverity, { icon: IconName; tone: string }> = {
    action: { icon: "exclamation-triangle", tone: "text-amber-600 dark:text-amber-400" },
    waiting: { icon: "clock", tone: "text-zinc-500 dark:text-zinc-400" },
    info: { icon: "information-circle", tone: "text-sky-600 dark:text-sky-400" },
  };

  const summary = $derived(noticeSummary(groups));
  const absolute = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
  let now = $state(Date.now());
  let slow = $state(false);
  let announcement = $state("");
  let wasManual = false;

  const updated = $derived.by(() => {
    if (freshness.generatedAt === undefined) return "";
    const age = formatAge(timestampFromMs(freshness.generatedAt), now);

    return age === "now" ? "Updated now" : `Updated ${age} ago`;
  });

  const text = $derived(loading ? `Loading ${items}…` : syncing && slow ? "Syncing…" : updated);
  const reserve = $derived([`Loading ${items}…`, "Syncing…", "Updated 59m ago"]);

  // Beside the pill a narrow bar has no room for the whole text: it says the same in fewer words, never cut off.
  const brief = $derived.by(() => {
    if (loading) return "Loading…";

    if (syncing && slow) return "Syncing…";

    return updated === "Updated now" ? "Just now" : updated.replace("Updated ", "");
  });

  const briefReserve = ["Loading…", "Syncing…", "Just now", "59m ago"];

  $effect(() => {
    if (freshness.generatedAt !== undefined) return subscribeTime((value) => (now = value), 10_000);
  });

  $effect(() => {
    if (!syncing) {
      slow = false;

      return;
    }

    const timer = setTimeout(() => (slow = true), SYNC_AFTER_MS);

    return () => clearTimeout(timer);
  });

  // Only a read the owner started is announced, once, when it ends. Clock ticks and silent reads stay quiet.
  $effect(() => {
    if (manual) {
      wasManual = true;
      announcement = "";
    } else if (wasManual) {
      wasManual = false;
      announcement = failed ? "Couldn't refresh the list" : `${items.charAt(0).toUpperCase()}${items.slice(1)} updated`;
    }
  });

  $effect(() => {
    if (!summary) open = false;
  });
</script>

<div
  class={["@container flex h-10 min-w-0 items-center justify-between gap-2 sm:h-8", className]}
  data-list-status-empty={!text && !summary ? "" : undefined}
>
  <p
    class={[
      "min-w-0 pl-2 text-sm/5 text-zinc-500 tabular-nums sm:text-xs/5 dark:text-zinc-400",
      summary && "@max-[15.5rem]:hidden",
    ]}
    {@attach tooltip(
      !loading && freshness.generatedAt !== undefined ? absolute.format(freshness.generatedAt) : undefined,
    )}
  >
    <span class={["contents", summary && "@max-[18.5rem]:hidden"]}>
      <SwapText {text} {reserve} class="max-w-full" />
    </span>
    {#if summary}
      <span class="hidden @max-[18.5rem]:contents">
        <SwapText text={brief} reserve={briefReserve} class="max-w-full" />
      </span>
    {/if}
  </p>
  <p class="sr-only" role="status">{announcement}</p>
  {#if summary}
    {@const look = looks[summary.severity]}
    {@const words = SEVERITY_TEXT[summary.severity]}
    <div class="flex min-w-0 shrink-0 @max-[15.5rem]:flex-1 @max-[15.5rem]:justify-end" transition:rise>
      <Popover
        bind:open
        label="List status"
        placement="top-end"
        sheet
        maxHeight="min(28rem, 70dvh)"
        class="w-80 max-w-[calc(100vw-1rem)]"
      >
        {#snippet trigger(props)}
          <PillButton {...props} chevronClass="rotate-180">
            <span class={["flex shrink-0", look.tone]}><Icon name={look.icon} size="sm" tone="inherit" /></span>
            <span class="min-w-0 truncate tabular-nums">
              <AnimatedNumber value={String(summary.count)} amount={summary.count} />
              {summary.count === 1 ? words.one : words.many}
            </span>
          </PillButton>
        {/snippet}
        <ListStatusPanel
          {items}
          {groups}
          freshness={loading ? "" : updated}
          {handlers}
          retrying={manual}
          ondone={() => (open = false)}
        />
      </Popover>
    </div>
  {/if}
</div>
