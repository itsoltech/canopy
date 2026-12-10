<script lang="ts">
  import { connectors } from "@canopy/contracts";
  import ConnectorAccounts from "#lib/features/connectors/ConnectorAccounts.svelte";
  import { decode } from "#lib/shared/wire.ts";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
  const listing = $derived(decode(connectors.ListConnectorsResponseSchema, data.connections));
</script>

<ConnectorAccounts {listing} />
