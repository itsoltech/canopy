<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";

  let { message, detail, class: className }: { message: string; detail: string; class?: ClassValue } = $props();
</script>

<Alert tone="error" class={className}>
  <p>{message}</p>
  <Disclosure class="mt-1">
    {#snippet summary()}Show details{/snippet}
    <p class="py-1 select-text">{detail}</p>
  </Disclosure>
</Alert>
