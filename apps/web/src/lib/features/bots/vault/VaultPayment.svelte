<script lang="ts">
  import type { bots } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import RequestField from "#lib/shared/ui/RequestField.svelte";
  import VaultNotice from "./VaultNotice.svelte";
  import type { Vault } from "./vault.svelte.ts";
  import { checkout } from "./vault.ts";

  let {
    request,
    botName,
    vault,
    class: className,
  }: { request: bots.VaultRequest; botName: string; vault: Vault; class?: ClassValue } = $props();

  const url = $derived(checkout(request));
  let confirming = $state(false);
</script>

<div class={["grid min-w-0 gap-3", className]}>
  <dl class="grid min-w-0 gap-1 @max-sm:*:grid-cols-[5rem_minmax(0,1fr)]">
    <RequestField label="Bot"><bdi>{botName}</bdi></RequestField>
    <RequestField label="Seller"><bdi>{request.merchant}</bdi></RequestField>
    <RequestField label="Website"><bdi dir="ltr">{request.origin}</bdi></RequestField>
    <RequestField label="Order"><bdi>{request.purpose}</bdi></RequestField>
    <RequestField label="Total"
      ><strong class="font-semibold tabular-nums">{request.amount} {request.currency}</strong></RequestField
    >
    <RequestField label="Method"><bdi>{request.method}</bdi></RequestField>
    <RequestField label="Terms"><bdi>{request.terms}</bdi></RequestField>
    <RequestField label="Checkout"><bdi dir="ltr">{request.checkoutUrl}</bdi></RequestField>
  </dl>
  {#if request.status === "pending"}
    {#if url}
      <Alert tone="warning">Check the seller, total and terms at checkout. If anything changes, don’t pay.</Alert>
      <p class="text-sm/5 text-muted">You pay on the seller’s site. Report the payment here only after you’ve paid.</p>
    {:else}
      <Alert tone="error">Canopy can’t open this checkout address. Ask the bot for a new request.</Alert>
    {/if}
    <div class="flex flex-col gap-2 @sm:flex-row @sm:flex-wrap @sm:items-center">
      {#if url}
        {#if vault.disabled}
          <Button size="sm" variant="primary" icon="arrow-top-right-on-square" disabled>Open checkout</Button>
        {:else}
          <ButtonLink
            size="sm"
            variant="primary"
            icon="arrow-top-right-on-square"
            href={url}
            target="_blank"
            rel="noopener noreferrer external">Open checkout</ButtonLink
          >
        {/if}
        <Button size="sm" disabled={vault.disabled} onclick={() => (confirming = true)}>Report payment</Button>
      {/if}
      <Button
        size="sm"
        variant="ghost"
        disabled={vault.disabled}
        loading={vault.busy === "decline"}
        onclick={() => void vault.update({ action: "decline" })}>Decline</Button
      >
    </div>

    {#if url}
      <Dialog bind:open={confirming} title="Report payment?" dismissible={!vault.busy}>
        <p class="text-base/6 sm:text-sm/6">
          Tell <bdi>{botName}</bdi> you paid <bdi>{request.merchant}</bdi>
          {request.amount}
          {request.currency}? Canopy can’t verify the payment with your bank.
        </p>
        <VaultNotice {vault} class="mt-4" />
        <DialogActions class="mt-5">
          <Button data-autofocus disabled={!!vault.busy} onclick={() => (confirming = false)}>Cancel</Button>
          <Button
            variant="primary"
            disabled={vault.disabled}
            loading={vault.busy === "report_paid"}
            onclick={() => void vault.update({ action: "report_paid" })}>Report payment</Button
          >
        </DialogActions>
      </Dialog>
    {/if}
  {/if}
</div>
