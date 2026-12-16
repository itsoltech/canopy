<script lang="ts">
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import Radio from "#lib/shared/ui/Radio.svelte";
  import ChatCard from "../components/ChatCard.svelte";
  import AccessScope from "./AccessScope.svelte";
  import VaultEntryDialog from "./VaultEntryDialog.svelte";
  import VaultNotice from "./VaultNotice.svelte";
  import VaultPayment from "./VaultPayment.svelte";
  import { Vault } from "./vault.svelte.ts";
  import { browserConsent, kindName, validScope } from "./vault.ts";

  let {
    botId,
    botName,
    requestId,
    class: className,
  }: { botId: string; botName: string; requestId: string; class?: ClassValue } = $props();

  const id = $props.id();
  const vault = untrack(() => new Vault(botId, requestId));
  const request = $derived(vault.data?.request);
  const payment = $derived(request?.operation === "payment");
  const consent = $derived(request && browserConsent(request.operation));
  const grantAction = $derived(consent?.grant ?? "grant");
  const grant = $derived(vault.data?.grants.find((item) => item.id === requestId && item.botId === botId));

  const matches = $derived(
    request
      ? (vault.data?.entries.filter(
          (entry) =>
            entry.kind === request.operation &&
            entry.origin === request.origin &&
            request.fields.every((key) => entry.fields.includes(key)),
        ) ?? [])
      : [],
  );

  let entryId = $state("");
  let adding = $state(false);

  const status = new Map([
    ["granted", "Access granted"],
    ["revoked", "Access revoked"],
    ["declined", "Request declined"],
    ["expired", "Request expired"],
    ["reported", "You reported this payment. Canopy can’t verify it with your bank."],
  ]);
</script>

<ChatCard
  labelledby={id}
  class={["@container grid min-w-0 gap-3 px-4 py-3 text-base/6 wrap-anywhere sm:text-sm/6", className]}
>
  <h3 {id} class="flex items-center gap-2 font-semibold">
    <Icon name="lock-closed" tone="muted" />
    {payment ? "Payment request" : request ? kindName(request.operation) : "Personal vault"}
  </h3>
  <VaultNotice {vault} />
  {#if request}
    {#if payment}
      <VaultPayment {request} {botName} {vault} />
    {:else if validScope(request)}
      <AccessScope {request} {botName} {grant} />
      {#if request.status === "pending"}
        {#if matches.length}
          <fieldset class="min-w-0" disabled={vault.disabled}>
            <legend class="mb-1 font-medium">Choose a vault entry</legend>
            {#each matches as entry (entry.id)}
              <label class="flex min-w-0 cursor-pointer items-start gap-2 py-2">
                <Radio
                  name={id}
                  checked={entryId === entry.id}
                  onchange={() => (entryId = entry.id)}
                  class="mt-0.5 sm:mt-1"
                />
                <bdi class="min-w-0">{entry.name}</bdi>
              </label>
            {/each}
          </fieldset>
        {/if}
        <div class="flex flex-col gap-2 @sm:flex-row @sm:flex-wrap @sm:items-center">
          {#if matches.length}
            <Button
              size="sm"
              variant="primary"
              disabled={vault.disabled || !matches.some((e) => e.id === entryId)}
              loading={vault.busy === grantAction}
              onclick={() => void vault.update({ action: grantAction, entryId })}
              >{consent?.allow ?? "Allow access"}</Button
            >
          {/if}
          <Button
            size="sm"
            variant={matches.length ? "secondary" : "primary"}
            disabled={vault.disabled}
            onclick={() => (adding = true)}>Add entry</Button
          >
          <Button
            size="sm"
            variant="ghost"
            disabled={vault.disabled}
            loading={vault.busy === "decline"}
            onclick={() => void vault.update({ action: "decline" })}>Decline</Button
          >
        </div>
        <VaultEntryDialog bind:open={adding} {vault} {botName} />
      {/if}
    {:else}
      <p role="alert">Canopy can’t handle this request. Ask the bot for a new one.</p>
    {/if}
    {#if request.status !== "pending"}
      <p role="status" class="font-medium">
        {#if consent && request.status === "granted"}
          {grant?.browserWorkerId ? consent.allowed : "Permission only"}
        {:else}
          {status.get(request.status) ?? "Request unavailable"}
        {/if}
      </p>
    {/if}
  {/if}
</ChatCard>
