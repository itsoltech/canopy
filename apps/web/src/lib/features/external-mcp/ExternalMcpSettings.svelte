<script lang="ts">
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import ExternalMcpConnectionStatus from "./ExternalMcpConnectionStatus.svelte";
  import ExternalMcpListener from "./ExternalMcpListener.svelte";
  import McpAuthorizations from "./McpAuthorizations.svelte";
  import McpProblem from "./McpProblem.svelte";
  import { useExternalMcp } from "./external-mcp.svelte.ts";
  import { savedListenerSettings } from "./listener-settings.ts";

  let { gatewayScope, class: className }: { gatewayScope: string; class?: ClassValue } = $props();
  const mcp = useExternalMcp(untrack(() => gatewayScope));
  const request = mcp.request;
  const status = $derived(request.data);
  const disabled = $derived(mcp.busy || Boolean(request.error));
</script>

<div class={["settings-stack", className]}>
  {#if request.error}
    <McpProblem title="Could not load MCP server settings" detail={request.error}>
      <p>{request.loaded ? "Showing the last known state." : "Check the connection to your gateway."}</p>
      <div>
        <Button size="sm" loading={request.loading} onclick={() => void request.reload()}>Retry</Button>
      </div>
    </McpProblem>
  {/if}
  {#if request.loaded}
    {#if status.supported}
      <!-- The live state and the endpoint come first: on a phone the URL stays in the first screen. -->
      <ExternalMcpConnectionStatus {status} />
      {#key JSON.stringify(savedListenerSettings(status))}
        <ExternalMcpListener {status} {disabled} onsave={mcp.update} />
      {/key}
      <McpAuthorizations {status} {disabled} onmanage={mcp.manage} />
    {:else}
      <Alert title="MCP server unavailable">Connect to a gateway that supports the MCP server.</Alert>
    {/if}
  {:else if !request.error}
    <p role="status" class="text-sm/5 text-muted">Loading MCP server settings…</p>
  {/if}
</div>
