<script module lang="ts">
  import { SvelteSet } from "svelte/reactivity";

  // Several setup events can refer to the same account. Hide the provisional status on all of them.
  const testing = new SvelteSet<string>();
</script>

<script lang="ts">
  import type { connectors } from "@canopy/contracts";
  import type { ConversationView } from "@canopy/domain/bot-chat";
  import { splitId } from "@canopy/domain/computers";
  import type { ClassValue } from "svelte/elements";
  import { testConnector } from "#lib/features/connectors/api.ts";
  import { connectionMessage, retryTest } from "#lib/features/connectors/connection-recovery.ts";
  import { useConnectorAccounts } from "#lib/features/connectors/accounts.svelte.ts";
  import ConnectorIcon from "#lib/features/connectors/ConnectorIcon.svelte";
  import ConnectAccountDialog from "#lib/features/connectors/ConnectAccountDialog.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";
  import StatusDot from "#lib/shared/ui/StatusDot.svelte";
  import ChatCard from "./ChatCard.svelte";

  let {
    conversation,
    accountId,
    class: className,
  }: { conversation: ConversationView; accountId: string; class?: ClassValue } = $props();

  const id = $props.id();
  let open = $state(false);
  let unverified = $state<bigint>();

  // The event carries an id local to the bot's home. Never resolve a linked bot against this gateway's accounts.
  const local = $derived(!conversation.nodeId && !splitId(conversation.id).node && !splitId(accountId).node);
  const catalog = useConnectorAccounts(() => (local ? { botId: conversation.id } : undefined));

  const account = $derived(
    catalog.accounts.find((a) => a.id === accountId && (a.allBots || a.botIds.includes(conversation.id))),
  );

  const type = $derived(catalog.types.find((t) => t.id === account?.connectorType));

  const action = $derived.by(() => {
    if (!account || !type?.authKinds.includes(account.authKind) || catalog.error) return;

    if (!["needs_reconnect", "disconnected", "error"].includes(account.status)) return;

    if (account.authKind === "oauth") return "Sign in";

    if (account.authKind === "headers") return "Add token";
  });

  // Automatic OAuth callbacks and changes from other clients arrive through the same scoped catalog.
  $effect(() => {
    if (!action) open = false;
  });

  // Save marks header credentials connected before MCP has accepted them. A failed test persists "error".
  async function check(saved: connectors.ConnectorAccount) {
    if (testing.has(saved.id)) return;
    testing.add(saved.id);
    unverified = saved.revision;

    try {
      const result = await testConnector(saved.id);

      if (result.account?.status === "connected" && !result.account.error) unverified = undefined;
    } catch {
      // A transport failure can leave the saved revision connected without a test result. Offer a retry.
    } finally {
      refresh();
      await catalog.reload();
      testing.delete(saved.id);
    }
  }

  function saved(account: connectors.ConnectorAccount) {
    if (account.id === accountId && account.authKind === "headers") void check(account);
    else refresh();
  }

  function refresh() {
    window.dispatchEvent(new Event("connectors-changed"));
  }
</script>

<svelte:window onfocus={() => open && refresh()} />
<svelte:document onvisibilitychange={() => open && !document.hidden && refresh()} />

<ChatCard labelledby={id} class={["@container px-4 py-3 text-base/6 sm:text-sm/6", className]}>
  {#if !local}
    <p {id}>Open this conversation on the bot’s computer to connect the account.</p>
  {:else if catalog.loading}
    <p {id} role="status" class="text-muted">Loading account…</p>
  {:else if catalog.error}
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p {id} role="status">{catalog.error}</p>
      <Button size="sm" onclick={() => void catalog.reload()}>Retry</Button>
    </div>
  {:else if account && type}
    <div class="flex flex-col items-start gap-3 @sm:flex-row @sm:items-center">
      <div class="max-w-full min-w-0 @sm:flex-1">
        <h3 {id} class="flex items-start gap-2 font-medium">
          <ConnectorIcon type={type.id} class="h-lh shrink-0" />
          <span class="min-w-0 wrap-anywhere">{type.name} · <bdi>{account.name}</bdi></span>
        </h3>
        <p dir="ltr" class="wrap-anywhere text-muted select-text">{account.url}</p>
        {#if !testing.has(accountId) && account.status === "error" && action}
          <p role="status" class="text-pretty wrap-anywhere text-rose-700 dark:text-rose-400">
            {account.error
              ? connectionMessage(account.error)
              : "The connection test failed. Check this account in Connectors."}
          </p>
        {/if}
      </div>
      {#if testing.has(accountId)}
        <p role="status" class="flex items-center gap-1.5 text-sm">
          <StatusDot tone="amber" active />Testing connection…
        </p>
      {:else if account.status === "error" && account.error && retryTest(account.error)}
        <Button size="sm" onclick={() => void check(account)}>Retry test</Button>
      {:else if action}
        <Button size="sm" onclick={() => (open = true)}>{action}</Button>
      {:else if account.revision === unverified}
        <div class="flex flex-wrap items-center gap-2">
          <p role="status" class="text-sm">Canopy saved the account but couldn’t verify the connection.</p>
          <Button size="sm" onclick={() => void check(account)}>Retry test</Button>
        </div>
      {:else if account.status === "connected"}
        <p role="status" class="flex items-center gap-1.5 text-sm"><StatusDot tone="emerald" />Connected</p>
      {:else}
        <a href="/connectors" class="underline underline-offset-2 focus-ring">Manage account</a>
      {/if}
    </div>
  {:else}
    <p {id} class="text-muted">
      This bot can’t use the account. <TextLink href="/connectors">Check access in Connectors</TextLink>
    </p>
  {/if}
</ChatCard>

{#if open && action && account && type}
  <ConnectAccountDialog bind:open {account} {type} credentialsOnly onsave={saved} />
{/if}
