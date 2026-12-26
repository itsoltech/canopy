<script lang="ts">
  import { pullRequestLook } from "@canopy/domain/github-pr";
  import { formatAge } from "@canopy/domain/format";
  import { formatCount } from "#lib/shared/format.ts";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import type { IconName } from "#lib/shared/ui/icons.ts";
  import LiveTime from "#lib/shared/ui/LiveTime.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import { pullRequestOpenHref, type ProjectPullRequest, type PullRequestInvolvement } from "./api.ts";
  import { checksOutcome, type ChecksOutcome } from "./pull-request-filters.ts";
  import PullRequestRowCues, { attentionCues } from "./PullRequestRowCues.svelte";
  import PullRequestState from "./PullRequestState.svelte";

  /**
   * A pull request in the project list, on two lines: its state icon, title and age, then its number, a state other
   * than open, the author, and at the end its checks, an approval and the threads linked to it. A third line shows
   * only for what needs the owner (a review asked of them, an assignment, changes requested, a row that opens on
   * GitHub). The row is a link, so it opens in a new tab or copies like one; a plain click resolves it in place.
   */
  let {
    row,
    involvement = "all",
    current = false,
    loading = false,
    onactivate,
  }: {
    row: ProjectPullRequest;
    /** The Involvement filter: a relation it already states is not repeated on the row. */
    involvement?: PullRequestInvolvement;
    current?: boolean;
    loading?: boolean;
    onactivate: (row: ProjectPullRequest) => void;
  } = $props();

  const CHECKS = {
    failure: { icon: "x-circle", label: "Checks failing", tone: "text-rose-700 dark:text-rose-400" },
    pending: { icon: "clock", label: "Checks pending", tone: "text-amber-700 dark:text-amber-400" },
    success: { icon: "check-circle", label: "Checks passed", tone: "text-emerald-700 dark:text-emerald-400" },
  } satisfies Record<ChecksOutcome, { icon: IconName; label: string; tone: string }>;

  const state = $derived(pullRequestLook(row.state));
  const outcome = $derived(checksOutcome(row.checksState));
  const checks = $derived(outcome && CHECKS[outcome]);
  const approved = $derived(row.reviewDecision === "approved");
  const cues = $derived(attentionCues(row, involvement));
  const href = $derived(pullRequestOpenHref(row));

  const threads = $derived(
    `Linked to ${formatCount(row.linkedThreadCount)} ${row.linkedThreadCount === 1 ? "thread" : "threads"}`,
  );

  const label = $derived(
    [
      `${state.label} pull request #${row.number}: ${row.title}`,
      row.author && `By ${row.author}`,
      checks?.label,
      approved && "Approved",
      row.linkedThreadCount > 0 && threads,
      ...cues.map((cue) => cue.label),
    ]
      .filter(Boolean)
      .join(". "),
  );

  /** A plain click resolves the row in place; a new tab, a new window or a download follows the link. */
  function activate(event: MouseEvent) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onactivate(row);
  }
</script>

<a
  {href}
  class={[
    "sidebar-row sidebar-row-padding flex w-full min-w-0 items-start gap-2 rounded-lg py-1.5 text-left focus-ring pointer-coarse:min-h-12",
    current ? "bg-zinc-950/6 dark:bg-white/8" : "hover:bg-zinc-950/4 dark:hover:bg-white/4",
  ]}
  data-guide={involvement === "review_requested" ? "pr-requested" : "pr-row"}
  aria-current={current ? "page" : undefined}
  aria-busy={loading || undefined}
  aria-label={label}
  onclick={activate}
>
  <span class="relative flex h-5 w-4 shrink-0 items-center justify-center">
    {#if loading}<Spinner />{:else}<PullRequestState state={row.state} iconOnly />{/if}
  </span>
  <span class="grid min-w-0 flex-1" aria-hidden="true">
    <span class="flex min-w-0 items-baseline gap-2">
      <TruncatedText
        text={row.title}
        class="sidebar-row-title min-w-0 flex-1 text-base/5 font-medium text-zinc-900 sm:text-sm/5 dark:text-zinc-100"
      />
      {#if row.updatedAt}
        {@const updatedAt = row.updatedAt}
        <LiveTime
          active
          format={(now) => formatAge(updatedAt, now)}
          class="shrink-0 text-sm/5 text-zinc-500 tabular-nums sm:text-xs/5 dark:text-zinc-400"
        />
      {/if}
    </span>
    <span class="flex min-w-0 items-center gap-1 text-sm/5 text-zinc-500 sm:text-xs/4.5 dark:text-zinc-400">
      <span class="shrink-0 tabular-nums">#{row.number}</span>
      {#if row.state !== "open"}<span>·</span><span class="shrink-0">{state.label}</span>{/if}
      {#if row.author}
        <!-- The author takes the room that is left; with too little for a few letters it wraps out of the line. -->
        <span class="flex h-5 min-w-0 flex-1 flex-wrap overflow-hidden sm:h-4.5">
          <span class="h-full"></span>
          <span class="flex min-w-10 flex-1 gap-1"
            ><span>·</span><span class="min-w-0 truncate">{row.author}</span></span
          >
        </span>
      {/if}
      <span class="ml-auto flex shrink-0 items-center gap-1.5 ps-1">
        <span class={["flex size-3.5 items-center justify-center", checks?.tone]} {@attach tooltip(checks?.label)}
          >{#if checks}<Icon name={checks.icon} size="sm" tone="inherit" />{/if}</span
        >
        {#if approved}<Badge compact tone="emerald">Approved</Badge>{/if}
        {#if row.linkedThreadCount}<span class="flex items-center gap-0.5 tabular-nums" {@attach tooltip(threads)}
            ><Icon name="chat-bubble-left-right" size="xs" />{formatCount(row.linkedThreadCount)}</span
          >{/if}
      </span>
    </span>
    {#if cues.length}<PullRequestRowCues {cues} />{/if}
  </span>
</a>
