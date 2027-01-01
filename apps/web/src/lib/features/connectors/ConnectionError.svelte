<script lang="ts">
  import type { connectors } from "@canopy/contracts";
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import FailureDetails from "#lib/features/failures/FailureDetails.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import { connectionMessage } from "./connection-recovery.ts";

  let {
    error,
    actions,
    class: className,
  }: { error: connectors.ConnectorError; actions?: Snippet; class?: ClassValue } = $props();
</script>

<Alert tone="error" class={className}>
  <div class="grid min-w-0 gap-2">
    <p class="text-pretty">{connectionMessage(error)}</p>
    {@render actions?.()}
    {#if error.detail}
      <Disclosure class="min-w-0">
        {#snippet summary()}Show details{/snippet}
        <FailureDetails message={error.detail} code="" source="" class="py-2" />
      </Disclosure>
    {/if}
  </div>
</Alert>
