<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import type { IconName } from "#lib/shared/ui/icons.ts";
  import { expand } from "#lib/shared/ui/motion.ts";
  import type { UpdateStatus } from "@canopy/domain/release/update-status";
  import UpdateBadge from "./UpdateBadge.svelte";
  import UpdatePercent from "./UpdatePercent.svelte";
  import UpdateProgress from "./UpdateProgress.svelte";
  import UpdateRowAction from "./UpdateRowAction.svelte";

  /**
   * The name, status and action share a row. Installed and target versions stay visible above status details or errors.
   */
  let {
    name,
    title = name,
    compact = false,
    icon,
    current,
    target = "",
    status,
    line = "",
    linePercent,
    lineTone,
    error = "",
    busy = false,
    progress,
    action,
    errorActions,
    class: className,
  }: {
    name: string;
    /** The full name in the tooltip when the row shows a shorter one ("This computer"). */
    title?: string;
    compact?: boolean;
    icon: IconName;
    current: string;
    target?: string | undefined;
    status: UpdateStatus | string;
    /** More detail about this update state. */
    line?: string;
    linePercent?: number | undefined;
    lineTone?: "amber" | undefined;
    error?: string;
    busy?: boolean;
    progress?: number | undefined;
    /** At most one icon button: Update, Restart to update, Retry, Install or details. */
    action?: Snippet | undefined;
    /** Shown with the full error once it is expanded (Dismiss). */
    errorActions?: Snippet | undefined;
    class?: ClassValue;
  } = $props();

  let expanded = $state(false);
  const versions = $derived(`${current || "Version unknown"}${target && target !== current ? ` → ${target}` : ""}`);
</script>

<div class={["relative min-w-0 py-2", className]}>
  <div class="flex min-w-0 items-center gap-2">
    <span class="flex h-5 shrink-0 items-center self-start"><Icon name={icon} /></span>
    <div class="min-w-0 flex-1">
      <div class="flex h-5 min-w-0 items-start gap-2">
        <p class="min-w-0 flex-1 truncate text-sm/5 font-medium" {title}>{name}</p>
        <!-- Size to the longest badge in the current font, including room for the app's three-digit progress. -->
        <span class="grid min-h-5 shrink-0 items-center justify-items-end *:col-start-1 *:row-start-1">
          <span aria-hidden="true" class="invisible px-1 text-sm/5 font-medium sm:text-xs/4">Newer than gateway</span>
          <UpdateBadge {status} percent={compact && !error ? linePercent : undefined} />
        </span>
      </div>
      <p
        class={[
          "mt-0.5 font-mono text-xs/4 text-muted tabular-nums select-text",
          compact ? "truncate" : "break-anywhere",
        ]}
        title={versions}
      >
        {versions}
      </p>
    </div>
    <UpdateRowAction {compact} children={action} />
  </div>
  {#if !compact && (error || line)}
    <div class="mt-1 ml-6 min-w-0 text-xs/4" transition:expand={{ instantReduced: true }}>
      {#if error}
        <button
          type="button"
          class="flex w-full min-w-0 rounded text-left text-rose-600 focus-ring dark:text-rose-400 desktop:cursor-pointer"
          aria-expanded={expanded}
          title={error}
          onclick={() => (expanded = !expanded)}
        >
          {#key error}<span
              class={[
                "t-swap min-w-0",
                expanded ? "break-anywhere max-h-40 scroll-stable overflow-y-auto select-text" : "truncate",
              ]}>{error}</span
            >{/key}
        </button>
        {#if expanded && errorActions}
          <div class="mt-1 grid gap-1">{@render errorActions()}</div>
        {/if}
      {:else}
        {#key line}<p
            class={[
              "t-swap break-anywhere tabular-nums",
              lineTone === "amber" ? "text-amber-700 dark:text-amber-400" : "text-muted",
            ]}
          >
            {line}
            {#if linePercent !== undefined}
              · <UpdatePercent value={linePercent} />
            {/if}
          </p>{/key}
      {/if}
    </div>
  {/if}
  {#if busy}<UpdateProgress
      label={`${name}: ${status}`}
      value={progress}
      class="t-rise absolute right-0 bottom-0.5 left-6"
    />{/if}
</div>
