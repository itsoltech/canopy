<script lang="ts">
  import { online } from "svelte/reactivity/window";
  import { useDesktopStatus } from "#lib/features/desktop/desktop-status.svelte.ts";
  import MigrationRecoveryLink from "#lib/features/desktop/migration/MigrationRecoveryLink.svelte";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";

  const overview = useOverview();
  const desktop = useDesktopStatus();
</script>

{#if overview.connection === "unavailable"}
  <div class="relative shrink-0 bg-surface">
    <Alert tone="warning" banner>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
        <p class="min-w-0 flex-1 basis-64">
          Canopy can’t reach the gateway.
          {#if online.current === false}
            Reconnect to your network to see the latest updates.
          {:else}
            {overview.resyncs > 0 ? "Updates may be missing while Canopy reconnects." : "Canopy retries automatically."}
          {/if}
        </p>
        <div class="flex flex-wrap gap-2 empty:hidden">
          {#if online.current !== false}
            <Button
              size="sm"
              loading={overview.recovery.retrying}
              onclick={() => window.dispatchEvent(new Event("canopy:reconnect"))}>Reconnect now</Button
            >
          {/if}
          {#if desktop.remoteAddress}
            <Button size="sm" variant="ghost" onclick={() => window.canopyDesktop?.openSettings()}
              >Edit gateway address</Button
            >
          {/if}
        </div>
      </div>
      <div class="mt-2 empty:hidden"><MigrationRecoveryLink /></div>
    </Alert>
  </div>
{/if}
