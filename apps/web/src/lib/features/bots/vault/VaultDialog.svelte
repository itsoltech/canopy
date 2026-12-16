<script lang="ts">
  import type { bots } from "@canopy/contracts";
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import InsetList from "#lib/shared/ui/InsetList.svelte";
  import VaultEntryDialog from "./VaultEntryDialog.svelte";
  import VaultHistory from "./VaultHistory.svelte";
  import VaultNotice from "./VaultNotice.svelte";
  import { Vault } from "./vault.svelte.ts";
  import { browserConsent, browserWorker, fieldList, kindName, profile, revokeLogin } from "./vault.ts";

  let { botId, onexited, class: className }: { botId: string; onexited: () => void; class?: ClassValue } = $props();

  const vault = untrack(() => new Vault(botId));
  const overview = useOverview();
  let open = $state(true);
  let adding = $state(false);
  let history = $state(false);
  let confirming = $state(false);
  let entryId = $state("");
  let grantId = $state("");
  const selected = $derived(vault.data?.entries.find((entry) => entry.id === entryId));
  const affected = $derived(grantsFor(entryId).filter((grant) => !grantId || grant.id === grantId));

  function grantsFor(entry: string) {
    return vault.data?.grants.filter((grant) => grant.entryId === entry) ?? [];
  }

  function confirmRemoval(entry: string, grant = "") {
    entryId = entry;
    grantId = grant;
    confirming = true;
  }

  async function remove() {
    if (!selected || (grantId && !affected.length)) return;

    if (await vault.update(grantId ? { action: "revoke", grantId } : { action: "delete", entryId })) confirming = false;
  }
</script>

{#snippet details(entry: bots.VaultEntry)}
  <div class="min-w-0">
    <h3 class="font-semibold"><bdi>{entry.name}</bdi></h3>
    <p>{kindName(entry.kind)} · <bdi dir="ltr">{entry.origin}</bdi></p>
    <p class="text-sm/5 text-muted">{fieldList(entry.fields)}</p>
  </div>
{/snippet}

{#snippet access(grant: bots.VaultGrant, removing = false)}
  {@const consent = browserConsent(grant.operation)}
  <p class="min-w-0 text-sm/5">
    <bdi class="font-medium">{grant.botName || grant.botId}</bdi> ·
    {grant.operation === "plausible" ? "Visitor counts and page views only" : fieldList(grant.fields)}
    {#if consent}
      {@const worker = browserWorker(overview.ownWorkers, grant.browserWorkerId)}
      <span class="block text-muted">
        {#if worker}{consent.allowed} on <bdi>{worker}</bdi>{:else if removing}Permission only{:else}{consent.legacy}{/if}
      </span>
    {/if}
  </p>
{/snippet}

<Dialog bind:open title="Personal vault" {onexited} stickyHeader size="lg" class={className}>
  <div class="grid min-w-0 gap-4 text-base/6 sm:text-sm/6">
    <VaultNotice {vault} />
    {#if vault.data}
      {#if vault.data.entries.length}
        <InsetList label="Vault entries">
          {#each vault.data.entries as entry (entry.id)}
            {@const grants = grantsFor(entry.id)}
            <li class="grid min-w-0 gap-3 p-4">
              <div class="flex items-start justify-between gap-3">
                {@render details(entry)}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={vault.disabled}
                  aria-label={`Delete “${entry.name}”`}
                  onclick={() => confirmRemoval(entry.id)}>Delete</Button
                >
              </div>
              {#if grants.length}
                <div class="grid min-w-0 gap-1">
                  <h4 class="text-sm font-medium text-muted">
                    {browserConsent(entry.kind) ? "Bot permissions" : "Bots with access"}
                  </h4>
                  {#each grants as grant (grant.id)}
                    <div class="flex min-w-0 items-center justify-between gap-3">
                      {@render access(grant)}
                      <Button
                        size="sm"
                        disabled={vault.disabled}
                        aria-label={`Revoke access for ${grant.botName || grant.botId} to “${entry.name}”`}
                        onclick={() => confirmRemoval(entry.id, grant.id)}>Revoke</Button
                      >
                    </div>
                  {/each}
                </div>
              {/if}
            </li>
          {/each}
        </InsetList>
      {:else}
        <div>
          <h3 class="font-medium">No vault entries yet</h3>
          <p class="text-muted">
            Save a login, address or Plausible API key. You choose which bots can use each entry.
          </p>
        </div>
      {/if}
    {/if}
  </div>
  {#snippet footer()}
    <DialogActions>
      <Button disabled={!vault.data || vault.disabled} onclick={() => (history = true)}>View history</Button>
      <Button icon="plus" variant="primary" disabled={!vault.data || vault.disabled} onclick={() => (adding = true)}
        >Add entry</Button
      >
    </DialogActions>
  {/snippet}
</Dialog>

<VaultEntryDialog bind:open={adding} {vault} />
<Dialog bind:open={history} title="Vault history" stickyHeader size="lg">
  <VaultNotice {vault} />
  {#if vault.data}
    <VaultHistory {vault} first={vault.data} />
  {/if}
</Dialog>
<Dialog
  bind:open={confirming}
  title={grantId ? "Revoke access?" : "Delete entry?"}
  dismissible={!vault.busy}
  stickyHeader
>
  <div class="grid min-w-0 gap-4 text-base/6 sm:text-sm/6">
    <VaultNotice {vault} />
    {#if selected && (!grantId || affected.length)}
      {@render details(selected)}
      {#if affected.length}
        <div class="grid min-w-0 gap-2">
          {#if !grantId}
            <p>Deleting this entry also revokes access for these bots.</p>
          {:else if browserConsent(selected.kind)}
            <p>The entry stays in your vault.</p>
          {:else}
            <p>This bot loses access to these fields. The entry stays in your vault.</p>
          {/if}
          {#if affected.some((grant) => grant.browserWorkerId)}
            {#if selected.kind === "login"}
              <p>{revokeLogin}</p>
            {:else if profile(selected.kind)}
              <p>Revoking access stops future form filling. It can’t remove details the website already received.</p>
            {/if}
          {/if}
          {#each affected as grant (grant.id)}
            {@render access(grant, true)}
          {/each}
        </div>
      {/if}
      {#if !grantId}<p>This permanently deletes the entry. Other entries stay in your vault.</p>{/if}
      <DialogActions>
        <Button data-autofocus disabled={!!vault.busy} onclick={() => (confirming = false)}>Cancel</Button>
        <Button variant="danger" disabled={vault.disabled} loading={!!vault.busy} onclick={() => void remove()}
          >{grantId ? "Revoke access" : "Delete entry"}</Button
        >
      </DialogActions>
    {:else if vault.data}
      <p role="status">{grantId ? "This bot no longer has access." : "This entry is no longer in the vault."}</p>
      <DialogActions><Button onclick={() => (confirming = false)}>Close</Button></DialogActions>
    {/if}
  </div>
</Dialog>
