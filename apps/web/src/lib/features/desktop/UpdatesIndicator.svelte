<script lang="ts">
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { hasCliUpdates } from "#lib/features/workers/cli-tools.svelte.ts";
  import { onMount, untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import SidebarFooterPopover from "#lib/features/navigation/SidebarFooterPopover.svelte";
  import IconButtonLink from "#lib/shared/ui/IconButtonLink.svelte";
  import ProgressRing from "#lib/shared/ui/ProgressRing.svelte";
  import { DesktopUpdatesState } from "./desktop-updates.svelte.ts";
  import { updateCenter } from "#lib/features/workers/updates.svelte.ts";
  import { updateIndicator } from "#lib/features/workers/update-indicator.ts";
  import CompactUpdates from "#lib/features/workers/CompactUpdates.svelte";
  import { updatesHeadline } from "#lib/features/workers/updates-headline.ts";
  import type { FooterPopover } from "#lib/features/navigation/footer-popovers.svelte.ts";
  import type { Placement } from "#lib/shared/ui/floating.ts";

  let {
    panel,
    placement,
    class: className,
  }: { panel: FooterPopover; placement?: Placement; class?: ClassValue } = $props();

  const updates = new DesktopUpdatesState();
  const center = updateCenter;
  const overview = useOverview();
  const cliAvailable = $derived(hasCliUpdates(overview.workers));
  const skillsAvailable = $derived(!!center.snapshot?.skillUpdates.length);
  const status = $derived(updates.status);

  const summary = $derived(
    updateIndicator(
      status,
      center.snapshot,
      updates.error || (center.readable ? center.error : ""),
      center.pending,
      updates.remote,
      center.gatewayTransition,
    ),
  );

  const phase = $derived(summary.phase);

  const busy = $derived(
    (phase === "checking" && (center.readable || !!status)) ||
      phase === "downloading" ||
      center.run?.state === "running",
  );

  const failed = $derived(phase === "error" || !!updates.error);
  const headline = $derived(updatesHeadline(center, updates, phase === "checking"));

  // Something waits for the user: an update to install or a download to restart into.
  const attention = $derived(
    !busy && !failed && (phase === "available" || phase === "ready" || cliAvailable || skillsAvailable),
  );

  const label = $derived(
    [
      "Open app updates",
      headline.text,
      cliAvailable && "Agent CLI updates available",
      skillsAvailable && phase !== "quiet" && "Skill updates available",
    ]
      .filter(Boolean)
      .join(". "),
  );

  onMount(() => updates.connect());

  $effect(() => {
    if (center.readable) return untrack(() => center.poll());
  });
</script>

<SidebarFooterPopover
  {panel}
  label="Updates"
  class={className}
  {placement}
  scrollable={false}
  panelClass="w-[min(22rem,calc(100vw-1rem))]"
>
  {#snippet trigger(props)}
    <div class="relative">
      <!-- ⟳ stays Check now's: the trigger shows the download tray, a ring while updating, a dot for attention.
           It opens App updates; hovering it shows the panel. -->
      <IconButtonLink
        {...props}
        href="/settings/app-updates#topic-status"
        icon={failed ? "exclamation-circle" : "arrow-down-tray"}
        {label}
        tooltipText={panel.isOpen() ? "" : undefined}
        aria-busy={busy || undefined}
        iconClass={[failed && "text-rose-600 dark:text-rose-400"]}
      />
      {#if busy && phase !== "checking"}<div class="pointer-events-none absolute inset-0 grid place-items-center">
          <ProgressRing label="Update progress" value={headline.progress ?? summary.progress} class="t-rise size-7" />
        </div>{/if}
      {#if attention}<span
          class="t-rise pointer-events-none absolute top-1.5 right-1.5 size-1.5 rounded-full bg-brand-600 dark:bg-brand-400"
          aria-hidden="true"
        ></span>{/if}
    </div>
  {/snippet}
  <CompactUpdates updates={center} app={updates} workers={overview.workers} onclose={panel.close} />
</SidebarFooterPopover>
