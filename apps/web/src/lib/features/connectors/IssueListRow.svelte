<script lang="ts">
  import { formatAge } from "@canopy/domain/format";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import LiveTime from "#lib/shared/ui/LiveTime.svelte";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import { issueHref, issueMemory } from "./issue-feed.svelte.ts";
  import { issueLook, issueStatus } from "./issue-look.ts";
  import type { IssueRow } from "./issues-api.ts";

  /**
   * An issue in the Issues list, a link that opens it in the view: its state icon, key and title, then in words its
   * workflow status, who it is assigned to and its last update.
   */
  let { row, current = false }: { row: IssueRow; current?: boolean } = $props();

  const look = $derived(issueLook(row.state));
  const status = $derived(issueStatus(row));

  const label = $derived(
    [`${row.key}: ${row.title}`, status, row.assigneeLabel && `Assigned to ${row.assigneeLabel}`]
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
      <span class="max-w-1/2 shrink-0 truncate text-zinc-500 tabular-nums dark:text-zinc-400">{row.key}</span>
      <TruncatedText text={row.title} class="sidebar-row-title flex-1 font-medium text-zinc-900 dark:text-zinc-100" />
    </span>
    <span class="flex min-w-0 items-center gap-1 pt-0.5 text-sm/5 text-zinc-500 sm:text-xs/4.5 dark:text-zinc-400">
      <Badge compact tone={look.tone} class="max-w-1/2 min-w-0 shrink-0"><span class="truncate">{status}</span></Badge>
      {#if row.assigneeLabel}<span class="min-w-0 truncate">{row.assigneeLabel}</span>{/if}
      {#if row.updatedAt}
        {@const updatedAt = row.updatedAt}
        <span>·</span>
        <LiveTime active format={(now) => formatAge(updatedAt, now)} class="shrink-0 tabular-nums" />
      {/if}
    </span>
  </span>
</a>
