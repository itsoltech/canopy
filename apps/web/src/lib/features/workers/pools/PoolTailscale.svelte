<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { tailscaleAdmin, tailscaleCredential, validTailscaleSecret } from "@canopy/domain/pool-editor";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import FieldError from "#lib/shared/ui/FieldError.svelte";
  import CredentialField from "./wizard/infra/CredentialField.svelte";
  import { configurationError, savePoolTailscale } from "./configuration.ts";

  let {
    revision,
    onsaved,
    compact = false,
  }: {
    revision: string;
    onsaved: (next: ui.WorkerPoolsSnapshot) => void;
    compact?: boolean;
  } = $props();

  let open = $state(false);
  let current = $state("");
  let credentials = $state<Record<string, string>>({});
  let saving = $state(false);
  let removing = $state(false);
  let error = $state("");

  function edit() {
    current = revision;
    error = "";
    removing = false;
    credentials = {};
    open = true;
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();

    if (saving) return;
    const secret = removing ? "" : (credentials[tailscaleCredential.key]?.trim() ?? "");

    if (!removing && !validTailscaleSecret(secret)) {
      error = "Enter an OAuth client secret starting with “tskey-client-”.";

      return;
    }

    error = "";
    saving = true;

    try {
      onsaved(await savePoolTailscale(current, secret, removing));
      open = false;
      credentials = {};
    } catch (cause) {
      error = configurationError(cause, "Couldn’t save Tailscale settings. Check the connection and try again.");
    } finally {
      saving = false;
    }
  }
</script>

<Button size={compact ? "sm" : "md"} onclick={edit}>{revision ? "Manage Tailscale" : "Set up Tailscale"}</Button>
<Dialog
  bind:open
  title={removing ? "Remove shared secret?" : "Tailscale for worker pools"}
  dismissible={!saving}
  onexited={() => (credentials = {})}
>
  <form onsubmit={save} class="grid min-w-0 gap-4 text-base/6 wrap-anywhere sm:text-sm/6">
    {#if removing}
      <p>Switch all pools that use Tailscale to Direct first. To revoke the client, use the Tailscale admin console.</p>
    {:else}
      <p>
        {current
          ? "Replacing the secret affects all pools that use Tailscale the next time a worker starts."
          : "New pools will use Tailscale automatically. Local Docker workers prefer a direct connection."}
      </p>
      <p class="text-muted">
        Create an OAuth client with write access to <code>auth_keys</code> for <code>tag:canopy-worker</code>. Limit
        this tag to the gateway port in your Tailscale access rules.
      </p>
      <div>
        <ButtonLink size="sm" href={tailscaleAdmin} target="_blank" rel="noopener noreferrer"
          >Open Tailscale admin console</ButtonLink
        >
      </div>
      <fieldset disabled={saving} class="min-w-0">
        <CredentialField field={tailscaleCredential} stored={!!current} bind:credentials />
      </fieldset>
      {#if compact}<p class="text-sm/5 text-muted">Canopy saves these settings even if you cancel pool setup.</p>{/if}
    {/if}
    {#if error}<FieldError message={error} />{/if}
    <DialogActions>
      {#if current && !removing}
        <Button
          variant="text"
          disabled={saving}
          onclick={() => {
            error = "";
            removing = true;
          }}>Remove secret…</Button
        >
      {/if}
      <Button disabled={saving} onclick={() => (open = false)}>Cancel</Button>
      <Button type="submit" variant={removing ? "danger" : "primary"} loading={saving}>
        {removing ? "Remove secret" : current ? "Replace secret" : "Save Tailscale settings"}
      </Button>
    </DialogActions>
  </form>
</Dialog>
