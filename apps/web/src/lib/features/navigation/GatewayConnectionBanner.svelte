<script lang="ts">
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
      The gateway is not responding. {overview.resyncs > 0 ? "Showing the last known state. " : ""}Retrying
      automatically.
      {#if desktop.remoteAddress}
        <div class="mt-2">
          <Button size="sm" onclick={() => window.canopyDesktop?.openSettings()}>Edit gateway address</Button>
        </div>
      {/if}
      <div class="mt-2 empty:hidden"><MigrationRecoveryLink /></div>
    </Alert>
  </div>
{/if}
