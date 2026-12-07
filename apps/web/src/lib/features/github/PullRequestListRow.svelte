<script lang="ts">
  import { checkLook, pullRequestLook } from "@canopy/domain/github-pr";
  import { formatAge } from "@canopy/domain/format";
  import { formatCount } from "#lib/shared/format.ts";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import LiveTime from "#lib/shared/ui/LiveTime.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import type { Tone } from "#lib/shared/ui/tone.ts";
  import type { ProjectPullRequest } from "./api.ts";
  import PullRequestState from "./PullRequestState.svelte";

  /**
   * A pull request in the project list: its state icon and title, then its number, author, last update and linked
   * threads, then in words what a touch screen can't hover for: a state other than open, its checks, the review
   * decision and `GitHub` for a row read only through a connector, which opens there.
   */
  let {
    row,
    current = false,
    loading = false,
    onactivate,
  }: {
    row: ProjectPullRequest;
    current?: boolean;
    loading?: boolean;
    onactivate: (row: ProjectPullRequest) => void;
  } = $props();

  const reviews = new Map<string, { label: string; tone: Tone }>([
    ["approved", { label: "Approved", tone: "emerald" }],
    ["changes_requested", { label: "Changes requested", tone: "rose" }],
    ["review_required", { label: "Review required", tone: "amber" }],
  ]);

  const review = $derived(reviews.get(row.reviewDecision));
  const checks = $derived(checkLook(row.checksState));
  const external = $derived(row.accessKind === "mcp");
  const state = $derived(pullRequestLook(row.state));

  const checkTones = new Map<string, string>([
    ["success", "text-emerald-700 dark:text-emerald-400"],
    ["danger", "text-rose-700 dark:text-rose-400"],
    ["warning", "text-amber-700 dark:text-amber-400"],
  ]);

  const checksText = $derived(
    checks.label === "Action required" ? "Checks need action" : `Checks ${checks.label.toLowerCase()}`,
  );

  const facts = $derived(row.state !== "open" || checks.tone !== "muted" || !!review || external);

  const threads = $derived(
    `Linked to ${formatCount(row.linkedThreadCount)} ${row.linkedThreadCount === 1 ? "thread" : "threads"}`,
  );

  const label = $derived(
    [
      `${state.label} pull request #${row.number}: ${row.title}`,
      row.author && `By ${row.author}`,
      checks.tone !== "muted" && checksText,
      review?.label,
      row.linkedThreadCount > 0 && threads,
      external && "Opens on GitHub",
    ]
      .filter(Boolean)
      .join(". "),
  );
</script>

<button
  type="button"
  class={[
    "sidebar-row sidebar-row-padding flex w-full min-w-0 items-start gap-2 rounded-lg py-1.5 text-left focus-ring pointer-coarse:min-h-12",
    current ? "bg-zinc-950/6 dark:bg-white/8" : "hover:bg-zinc-950/4 dark:hover:bg-white/4",
  ]}
  aria-current={current ? "page" : undefined}
  aria-busy={loading || undefined}
  aria-label={label}
  onclick={() => onactivate(row)}
>
  <span class="relative flex h-5 w-4 shrink-0 items-center justify-center">
    {#if loading}<Spinner />{:else}<PullRequestState state={row.state} iconOnly />{/if}
  </span>
  <span class="grid min-w-0 flex-1" aria-hidden="true">
    <span
      class="sidebar-row-title min-w-0 truncate text-base/5 font-medium text-zinc-900 sm:text-sm/5 dark:text-zinc-100"
      >{row.title}</span
    >
    <span class="flex min-w-0 items-center gap-1 text-sm/5 text-zinc-500 sm:text-xs/4.5 dark:text-zinc-400">
      <span class="shrink-0 tabular-nums">#{row.number}</span>
      {#if row.author}<span>·</span><span class="min-w-0 truncate">{row.author}</span>{/if}
      {#if row.updatedAt}
        {@const updatedAt = row.updatedAt}
        <span>·</span>
        <LiveTime active format={(now) => formatAge(updatedAt, now)} class="shrink-0 tabular-nums" />
      {/if}
      {#if row.linkedThreadCount}<span
          class="ml-auto flex shrink-0 items-center gap-0.5 ps-1 tabular-nums"
          title={threads}><Icon name="chat-bubble-left-right" size="xs" />{formatCount(row.linkedThreadCount)}</span
        >{/if}
    </span>
    {#if facts}
      <span
        class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 pt-0.5 text-sm/5 text-zinc-600 sm:text-xs/4.5 dark:text-zinc-300"
      >
        {#if row.state !== "open"}<span>{state.label}</span>{/if}
        {#if checks.tone !== "muted"}<span class={["flex items-center gap-1", checkTones.get(checks.tone)]}
            ><Icon name={checks.icon} size="xs" tone="inherit" />{checksText}</span
          >{/if}
        {#if review}<Badge compact tone={review.tone}>{review.label}</Badge>{/if}
        {#if external}<span class="flex items-center gap-0.5 text-zinc-500 dark:text-zinc-400"
            ><Icon name="arrow-top-right-on-square" size="xs" />GitHub</span
          >{/if}
      </span>
    {/if}
  </span>
</button>
