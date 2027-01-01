<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import type { Vault } from "./vault.svelte.ts";

  let { vault, class: className }: { vault: Vault; class?: ClassValue } = $props();
</script>

{#if vault.error}
  <Alert tone="error" class={className}>
    {vault.error}
    {#snippet actions()}
      <Button size="sm" loading={vault.loading} onclick={() => void vault.load()}>Refresh</Button>
    {/snippet}
  </Alert>
{:else if !vault.data}
  <p role="status" class={["flex items-center gap-2 text-muted", className]}><Spinner />Loading vault…</p>
{/if}
