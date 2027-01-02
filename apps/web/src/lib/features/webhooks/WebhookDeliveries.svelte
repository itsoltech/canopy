<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { onMount } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import FailureDetails from "#lib/features/failures/FailureDetails.svelte";
  import { useConnectionRequest } from "#lib/features/network/connection-request.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import CopyButton from "#lib/shared/ui/CopyButton.svelte";
  import { manageWebhooks } from "./api.ts";
  import DeliveryResult from "./DeliveryResult.svelte";
  import { successful } from "./webhook-options.ts";
  import WebhookProblem from "./WebhookProblem.svelte";

  let {
    webhook,
    gatewayScope,
    onclose,
    class: className,
  }: { webhook: ui.Webhook; gatewayScope: string; onclose: () => void; class?: ClassValue } = $props();

  let open = $state(true);
  const controller = new AbortController();

  const request = useConnectionRequest<ui.WebhookDelivery[]>([], async () => {
    const response = await manageWebhooks(gatewayScope, { action: "logs", webhookId: webhook.id }, controller.signal);

    return response.deliveries;
  });

  onMount(() => {
    void request.reload();

    return () => controller.abort();
  });
</script>

<Dialog
  bind:open
  title="Recent deliveries"
  description="{webhook.name} · {webhook.urlOrigin}"
  size="lg"
  stickyHeader
  onexited={onclose}
  class={className}
>
  <div class="grid min-w-0 grid-cols-1 gap-3">
    {#if request.error}
      <WebhookProblem
        title="Could not load deliveries"
        advice="Check your connection, then refresh the list."
        detail={request.error}
      />
    {:else if !request.loaded}
      <p role="status" class="text-sm/5 text-muted">Loading deliveries…</p>
    {/if}
    {#if request.data.length}
      <ol role="list" class="divide-y divide-divider">
        {#each request.data as delivery (delivery.id)}
          <li class="grid min-w-0 gap-1 py-3 first:pt-0 last:pb-0">
            <DeliveryResult {delivery} detailed />
            <Disclosure summaryClass="text-sm/5 text-muted">
              {#snippet summary()}Show details{/snippet}
              <div class="grid gap-1 pt-2 text-sm/5">
                {#if !successful(delivery)}
                  <p class="text-pretty text-muted">
                    Check the receiver and its authentication, then test the webhook.
                  </p>
                  {#if delivery.error}
                    <FailureDetails message={delivery.error} code="" source="" />
                  {/if}
                {/if}
                <p class="font-mono select-text">{delivery.event}</p>
                <div class="flex min-w-0 items-center gap-2">
                  <p class="min-w-0 wrap-anywhere text-muted select-text">Delivery ID · {delivery.id}</p>
                  <CopyButton text={delivery.id} label="Copy delivery ID" />
                </div>
              </div>
            </Disclosure>
          </li>
        {/each}
      </ol>
    {:else if request.loaded && !request.error}
      <div class="grid gap-1">
        <h3 class="font-medium">No deliveries yet</h3>
        <p class="text-sm/5 text-muted">Send a test or wait for a matching event.</p>
      </div>
    {/if}
  </div>
  {#snippet footer()}
    <div class="flex justify-end">
      <Button icon="arrow-path" loading={request.loading} onclick={() => void request.reload()}
        >Refresh deliveries</Button
      >
    </div>
  {/snippet}
</Dialog>
