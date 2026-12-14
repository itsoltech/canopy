<script lang="ts">
  import Automations from "#lib/features/automations/Automations.svelte";
  import GatewayCompatibility from "#lib/features/desktop/GatewayCompatibility.svelte";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import TopBar from "#lib/features/navigation/TopBar.svelte";
  import { usePageTitle } from "#lib/page-title.svelte.ts";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
  const capabilities = useGatewayCapabilities();

  usePageTitle(() => ["Automations"]);
</script>

<div class="flex size-full min-h-0 min-w-0 flex-col">
  <TopBar><Crumb>Automations</Crumb></TopBar>
  <div class="flex min-h-0 min-w-0 flex-1 flex-col">
    {#if capabilities && capabilities.confirms("/automations") === false}
      <GatewayCompatibility message={capabilities.unavailableMessage("/automations")} desktopActions={false} />
    {:else}
      <Automations schedules={data.schedules} />
    {/if}
  </div>
</div>
