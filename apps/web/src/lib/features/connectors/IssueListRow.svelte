<script lang="ts">
  import { formatAge } from "@canopy/domain/format";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import LiveTime from "#lib/shared/ui/LiveTime.svelte";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import { issueHref, issueMemory } from "./issue-feed.svelte.ts";
  import { assignedToViewer } from "./issue-filters.ts";
  import { issueLook, issueStatus } from "./issue-look.ts";
  import type { IssueRow } from "./issues-api.ts";

  /**
   * An issue in the Issues list, a link that opens it in the view. The first line holds its state icon, key, title
   * and, at the end, its last update; the second its workflow status and who it is assigned to, `You` for the owner.
   * A long key keeps its number.
   */
  let { row, current = false }: { row: IssueRow; current?: boolean } = $props();

  const look = $derived(issueLook(row.state));
  const status = $derived(issueStatus(row));
  const mine = $derived(assignedToViewer(row));

  // A long key is cut before its number (`itsoltech/gak…#418`): the number tells two issues of a repository apart.
  const key = $derived.by(() => {
    const [, lead = row.key, number = ""] = /^(.*?)([#-]\d+)$/u.exec(row.key) ?? [];

    return { lead, number };
  });

  const label = $derived(
    [
      `${row.key}: ${row.title}`,
      status,
      mine ? "Assigned to you" : row.assigneeLabel && `Assigned to ${row.assigneeLabel}`,
    ]
      .filter(Boolean)
      .join(". "),
  );
</script>

<a
  href={issueHref(row)}
  class={[
    "sidebar-row sidebar-row-padding flex w-full min-w-0 items-start gap-2 rounded-lg py-1.5 text-left focus-ring pointer-coarse:min-h-12",
    current ? "bg-zinc-950/6 dark:bg-white/8" : "hover:bg-zinc-950/4 dark:hover:bg-white/4",
  ]}
  aria-current={current ? "page" : undefined}
  aria-label={label}
  onclick={() => (issueMemory.opened = row)}
>
  <span class="flex h-5 w-4 shrink-0 items-center justify-center" aria-hidden="true">
    <Icon name={look.icon} size="sm" tone="inherit" class={look.iconClass} />
  </span>
  <span class="grid min-w-0 flex-1" aria-hidden="true">
    <span class="flex min-w-0 items-baseline gap-1.5 text-base/5 sm:text-sm/5">
      <span class="flex max-w-1/2 min-w-0 shrink-0 text-zinc-500 tabular-nums dark:text-zinc-400">
        <span class="min-w-0 truncate">{key.lead}</span><span class="shrink-0">{key.number}</span>
      </span>
      <TruncatedText text={row.title} class="sidebar-row-title flex-1 font-medium text-zinc-900 dark:text-zinc-100" />
      {#if row.updatedAt}
        {@const updatedAt = row.updatedAt}
        <LiveTime
          active
          format={(now) => formatAge(updatedAt, now)}
          class="shrink-0 text-sm/5 text-zinc-500 tabular-nums sm:text-xs/5 dark:text-zinc-400"
        />
      {/if}
    </span>
    <span class="flex min-w-0 items-center gap-1 pt-0.5 text-sm/5 text-zinc-500 sm:text-xs/4.5 dark:text-zinc-400">
      <Badge compact tone={look.tone} class="max-w-1/2 min-w-0 shrink-0"><span class="truncate">{status}</span></Badge>
      {#if mine}
        <span class="shrink-0 font-medium text-zinc-700 dark:text-zinc-300">You</span>
      {:else if row.assigneeLabel}
        <span class="min-w-0 truncate">{row.assigneeLabel}</span>
      {/if}
    </span>
  </span>
</a>
