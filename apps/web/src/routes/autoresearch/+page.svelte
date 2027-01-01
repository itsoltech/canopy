<script lang="ts">
  import Autoresearch from "#lib/features/autoresearch/Autoresearch.svelte";
  import GatewayCompatibility from "#lib/features/desktop/GatewayCompatibility.svelte";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import TopBar from "#lib/features/navigation/TopBar.svelte";
  import { usePageTitle } from "#lib/page-title.svelte.ts";

  const gateway = useGatewayCapabilities();
  const supported = $derived(gateway?.confirms("/autoresearch"));

  usePageTitle(() => ["Autoresearch"]);
</script>

<div class="flex size-full min-h-0 min-w-0 flex-col">
  {#if !supported}<TopBar><Crumb>Autoresearch</Crumb></TopBar>{/if}
  {#if supported === false && gateway}
    <GatewayCompatibility message={gateway.unavailableMessage("/autoresearch")} desktopActions={false} />
  {:else if supported}
    {#key gateway?.clientPreferencesScope}
      <Autoresearch scope={gateway?.clientPreferencesScope ?? ""} />
    {/key}
  {/if}
</div>
