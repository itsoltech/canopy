<script lang="ts">
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import TopBar from "#lib/features/navigation/TopBar.svelte";
  import ThreadReview from "#lib/features/thread-changes/ThreadReview.svelte";
  import { usePageTitle } from "#lib/page-title.svelte.ts";

  const capabilities = useGatewayCapabilities();
  const scope = $derived(capabilities?.clientPreferencesScope);

  usePageTitle(() => ["Thread changes"]);
</script>

<div class="flex h-full min-h-0 flex-col">
  <TopBar><Crumb>Thread changes</Crumb></TopBar>
  <div class="min-h-0 flex-1 scroll-stable overflow-y-auto">
    {#if scope}
      {#key scope}<ThreadReview {scope} />{/key}
    {/if}
  </div>
</div>
