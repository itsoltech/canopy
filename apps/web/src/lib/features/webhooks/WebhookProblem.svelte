<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import FailureDetails from "#lib/features/failures/FailureDetails.svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";

  let {
    title,
    advice,
    detail,
    class: className,
  }: {
    title: string;
    advice: string;
    detail: string;
    class?: ClassValue;
  } = $props();
</script>

<Alert tone="error" {title} class={className}>
  <p>{advice}</p>
  {#if detail}
    <Disclosure>
      {#snippet summary()}Show details{/snippet}
      <FailureDetails message={detail} code="" source="" class="py-2" />
    </Disclosure>
  {/if}
</Alert>
