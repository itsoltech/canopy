<script lang="ts">
  import type { bots } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import RequestField from "#lib/shared/ui/RequestField.svelte";
  import { botList } from "../bot-list.svelte.ts";
  import { browserConsent, browserWorker, fieldList, revokeLogin } from "./vault.ts";

  let {
    request,
    botName,
    grant,
    class: className,
  }: {
    request: bots.VaultRequest;
    botName: string;
    grant?: bots.VaultGrant | undefined;
    class?: ClassValue;
  } = $props();

  const overview = useOverview();
  const consent = $derived(browserConsent(request.operation));

  const worker = $derived.by(() => {
    if (!consent) return;

    // Browser access stays bound to the approved worker even if the bot later moves.
    const workerId =
      request.status === "pending"
        ? botList.list.find((bot) => !bot.nodeId && bot.id === request.botId)?.configuration?.workerId
        : grant?.browserWorkerId;

    return browserWorker(overview.ownWorkers, workerId);
  });
</script>

<div class={["@container grid min-w-0 gap-3 text-base/6 sm:text-sm/6", className]}>
  <dl class="grid min-w-0 gap-1 @max-sm:*:grid-cols-[5rem_minmax(0,1fr)]">
    <RequestField label="Bot"><bdi>{botName}</bdi></RequestField>
    {#if worker}<RequestField label="Worker"><bdi>{worker}</bdi></RequestField>{/if}
    <RequestField label="Website"><bdi dir="ltr">{request.origin}</bdi></RequestField>
    <RequestField label="Purpose"><bdi>{request.purpose}</bdi></RequestField>
    <RequestField label="Fields">{fieldList(request.fields)}</RequestField>
  </dl>
  {#if request.status === "pending" || request.status === "granted"}
    {#if consent}
      <div class="grid gap-2 text-sm/5 text-pretty">
        {#if request.status === "granted" && !grant?.browserWorkerId}
          <p>{consent.legacy}</p>
        {:else if request.operation === "login"}
          <p>
            {#if request.status === "pending"}Use only a trusted worker.{/if}
            This bot can sign in to this site on its worker for tasks you request. It can reuse the session until it expires
            or you revoke access.
          </p>
          <p>
            No AI model receives your username or password. You handle CAPTCHAs, two-factor authentication and payments.
          </p>
          <p class="text-muted">{revokeLogin}</p>
        {:else}
          <p>
            {#if request.status === "pending"}Use only a trusted worker.{/if}
            This bot can fill only these fields on this site for tasks you request. Access stays on {worker
              ? "this worker"
              : "the bot’s worker"} until you revoke it.
          </p>
          <p>You review and submit the form yourself. You handle all payments.</p>
        {/if}
      </div>
    {:else}
      <p class="text-sm/5 text-pretty text-muted">
        The bot can only read visitor counts and page views for the site you choose. Your API key stays private. Access
        lasts until you revoke it. You approve each payment separately.
      </p>
    {/if}
  {/if}
</div>
