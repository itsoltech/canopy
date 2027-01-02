<script lang="ts">
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import Webhooks from "#lib/features/webhooks/Webhooks.svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";

  const capabilities = useGatewayCapabilities();
  const gatewayScope = $derived(capabilities?.clientPreferencesScope);
</script>

{#if gatewayScope}
  {#key gatewayScope}
    <Webhooks {gatewayScope} />
  {/key}
{:else if capabilities?.state === "unavailable"}
  <Alert tone="error" title="Could not reach the gateway">
    Check that your gateway is running, then retry.
    {#snippet actions()}
      <Button size="sm" onclick={() => void capabilities.reload(true)}>Retry</Button>
    {/snippet}
  </Alert>
{:else}
  <p role="status" class="text-sm/5 text-muted">Loading webhooks…</p>
{/if}
