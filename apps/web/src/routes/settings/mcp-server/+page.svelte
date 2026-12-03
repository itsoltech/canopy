<script lang="ts">
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import ExternalMcpSettings from "#lib/features/external-mcp/ExternalMcpSettings.svelte";
  import { useSettingsRoute } from "#lib/features/settings/settings-route.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";

  const capabilities = useGatewayCapabilities();
  const settingsRoute = useSettingsRoute();
  const gatewayScope = $derived(capabilities?.clientPreferencesScope);
</script>

{#if gatewayScope && settingsRoute.inOverlay}
  {#key gatewayScope}
    <ExternalMcpSettings {gatewayScope} />
  {/key}
{:else if capabilities?.state === "unavailable"}
  <Alert tone="error" title="Could not reach the gateway">
    Check that your gateway is running, then retry.
    {#snippet actions()}
      <Button size="sm" onclick={() => void capabilities.reload(true)}>Retry</Button>
    {/snippet}
  </Alert>
{:else}
  <p role="status" class="text-sm/5 text-zinc-500 dark:text-zinc-400">Loading MCP server settings…</p>
{/if}
