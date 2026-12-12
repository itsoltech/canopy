<script lang="ts">
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { formatLocalDateTime, formatSpan } from "#lib/shared/format.ts";
  import { sourceName, sourcePath, sourceType, type Decision } from "./decision.ts";

  let { decision, now, onclose }: { decision: Decision; now?: number; onclose: () => void } = $props();
  const overview = useOverview();
  const project = $derived(decision.kind === "thread" ? overview.project(decision.thread.projectId) : undefined);

  const parent = $derived(
    decision.kind === "thread" ? overview.threads.get(decision.thread.parentThreadId) : undefined,
  );

  const origin = $derived([sourceType(decision), project?.name, parent?.title].filter(Boolean).join(" · "));

  const path = $derived(
    sourcePath(decision) + (decision.kind === "bot" ? `?request=${encodeURIComponent(decision.approval.id)}` : ""),
  );
</script>

<div class="mb-4 grid gap-1 wrap-anywhere">
  <div class="flex items-baseline justify-between gap-3 text-sm/5 text-zinc-600 dark:text-zinc-400">
    <p>{origin}</p>
    <a
      class="shrink-0 font-medium underline underline-offset-4 focus-ring hover:text-ink"
      href={path}
      onclick={onclose}
    >
      {decision.kind === "bot" ? "Open chat" : "Open thread"}
    </a>
  </div>
  <h3 class="text-lg/6 font-semibold">{sourceName(decision)}</h3>
  {#if now !== undefined}
    <div class="flex flex-wrap gap-x-3 text-sm/5 text-zinc-600 tabular-nums sm:text-xs/5 dark:text-zinc-400">
      {#if decision.createdAt}
        <span title={formatLocalDateTime(new Date(decision.createdAt))}
          >Waiting {formatSpan(now - decision.createdAt)}</span
        >
      {/if}
      {#if decision.expiresAt}
        <span>Expires {formatLocalDateTime(new Date(decision.expiresAt))}</span>
      {/if}
    </div>
  {/if}
</div>
