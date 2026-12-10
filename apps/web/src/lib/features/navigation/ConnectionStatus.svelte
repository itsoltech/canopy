<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import StatusDot from "#lib/shared/ui/StatusDot.svelte";
  import type { Tone } from "#lib/shared/ui/tone.ts";
  import type { OverviewConnection } from "#lib/features/overview/overview-state.svelte.ts";
  import type { RecoverySnapshot } from "@canopy/client-state/connection-recovery";
  import Popover from "#lib/shared/ui/Popover.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import type { Placement } from "#lib/shared/ui/floating.ts";

  /**
   * Gateway connection of this tab, announced politely when it changes. `quietWhenLive`: the gateway is part of this
   * app (desktop local mode), so only trouble is worth showing.
   */
  let {
    connection,
    hasSnapshot,
    quietWhenLive = false,
    recovery,
    placement = "top-end",
    class: className,
  }: {
    connection: OverviewConnection;
    hasSnapshot: boolean;
    quietWhenLive?: boolean;
    recovery?: RecoverySnapshot;
    placement?: Placement;
    class?: ClassValue;
  } = $props();

  let open = $state(false);
  let now = $state(Date.now());

  $effect(() => {
    if (!open || !recovery?.retryAt) return;
    now = Date.now();
    const timer = setInterval(() => (now = Date.now()), 1000);

    return () => clearInterval(timer);
  });

  const seconds = $derived(Math.max(0, Math.ceil(((recovery?.retryAt ?? now) - now) / 1000)));
  const visible = $derived(!(quietWhenLive && connection === "live") || open);

  const look = $derived(
    (
      {
        live: { tone: "emerald", label: "Connected" },
        reconnecting: { tone: "amber", label: "Reconnecting…" },
        unavailable: { tone: "rose", label: "Gateway unavailable" },
      } satisfies Record<OverviewConnection, { tone: Tone; label: string }>
    )[connection],
  );
</script>

<!-- The live region stays mounted while quiet, so a later reconnect is still announced. -->
<span class="sr-only" role="status">{look.label}</span>
{#if visible}
  <Popover bind:open label="Connection" {placement} sheet class="w-80 max-w-[calc(100vw-1rem)]">
    {#snippet trigger(props)}
      <button
        type="button"
        {...props}
        aria-label={`${look.label}. Show connection details`}
        title={look.label}
        class={[
          "grid size-9 shrink-0 place-items-center rounded-lg focus-ring hover:bg-zinc-950/5 sm:size-8 dark:hover:bg-white/5",
          className,
        ]}
      >
        <StatusDot tone={look.tone} active={connection === "reconnecting"} />
      </button>
    {/snippet}
    <div class="grid gap-3 p-3 text-base/6 sm:text-sm/5">
      <div class="flex items-center gap-2" role="status">
        <StatusDot tone={look.tone} />
        <h2 class="font-medium">{look.label}</h2>
      </div>
      <p class="h-12 text-muted sm:h-10">
        {connection === "live"
          ? "Live updates are on."
          : hasSnapshot
            ? "Showing the last known state."
            : "Waiting for the first update."}
      </p>
      <div class="flex h-5 items-center gap-2 text-muted">
        <span class="size-4"
          >{#if connection !== "live" && recovery?.retrying}<Spinner />{/if}</span
        >
        <span class="tabular-nums"
          >{connection === "live"
            ? ""
            : seconds && !recovery?.retrying
              ? `Retrying in ${seconds.toLocaleString()} s`
              : "Retrying…"}</span
        >
      </div>
      <div class="flex h-8 justify-end gap-2">
        {#if connection !== "live" && window.canopyDesktop}
          <Button size="sm" variant="ghost" class="mr-auto" onclick={() => window.canopyDesktop?.openSettings()}
            >Open desktop settings</Button
          >
        {/if}
        <Button
          size="sm"
          disabled={connection === "live"}
          onclick={() => window.dispatchEvent(new Event("canopy:reconnect"))}>Reconnect now</Button
        >
      </div>
    </div>
  </Popover>
{/if}
