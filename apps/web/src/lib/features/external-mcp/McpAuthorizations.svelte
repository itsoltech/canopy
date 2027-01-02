<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import SettingsRow from "#lib/shared/ui/SettingsRow.svelte";
  import { toast } from "#lib/shared/ui/toast.svelte.ts";
  import McpAppRow from "./McpAppRow.svelte";
  import McpProblem from "./McpProblem.svelte";
  import type { AuthorizationAction } from "./external-mcp.svelte.ts";

  let {
    status,
    disabled,
    onmanage,
    class: className,
  }: {
    status: ui.ExternalMcpStatus;
    disabled: boolean;
    onmanage: (action: AuthorizationAction, id: string) => Promise<string>;
    class?: ClassValue;
  } = $props();

  const outcome = {
    approve: { done: "Request approved", failed: "Could not approve the request" },
    reject: { done: "Request rejected", failed: "Could not reject the request" },
    revoke: { done: "Authorization revoked", failed: "Could not revoke authorization" },
  };

  let actionError = $state<{ title: string; detail: string }>();
  let revokeError = $state("");
  let revokeOpen = $state(false);
  let revoking = $state(false);
  let selectedApp = $state.raw<ui.ExternalMcpApplication>();

  const canApprove = $derived(
    status.listening && !disabled && (status.exposure !== "tailscale" || status.tailscale?.state === "on"),
  );

  const pendingCount = $derived(status.pending.length);
  const mayRevoke = $derived(status.applications.some((app) => app.id === selectedApp?.id));

  async function manage(action: AuthorizationAction, id: string) {
    actionError = undefined;
    revokeError = "";
    revoking = action === "revoke";

    try {
      const detail = await onmanage(action, id);

      if (detail) {
        if (action === "revoke") revokeError = detail;
        else actionError = { title: outcome[action].failed, detail };

        return;
      }

      revokeOpen = false;
      toast(outcome[action].done);
    } finally {
      revoking = false;
    }
  }

  function askToRevoke(app: ui.ExternalMcpApplication) {
    selectedApp = app;
    revokeError = "";
    revokeOpen = true;
  }
</script>

<div class={["settings-stack", className]}>
  {#if actionError}
    <McpProblem title={actionError.title} detail={actionError.detail}>
      <p>If the request still appears below, check its details and try again.</p>
    </McpProblem>
  {/if}
  {#if status.enabled || pendingCount}
    <SettingsGroup title="Authorization requests">
      {#if pendingCount}
        <div class="grid gap-1 px-(--settings-row-x) py-(--settings-row-y) text-sm/5 text-muted">
          <p>Match the request ID and redirect URL shown in your browser.</p>
          <p>The app can read projects, threads and bot messages across this gateway.</p>
          <p>It can start and control Canopy tasks.</p>
          <p>It can use webhooks to send final answers and pending questions to other apps.</p>
        </div>
        <ul role="list" class="divide-y divide-divider">
          {#each status.pending as request (request.id)}
            <McpAppRow
              name={request.clientName}
              clientId={request.clientId}
              redirectUri={request.redirectUri}
              requestId={request.id}
              expiresAt={request.expiresAtEpochMs}
            >
              {#snippet actions()}
                <Button size="sm" variant="ghost" {disabled} onclick={() => void manage("reject", request.id)}
                  >Reject request</Button
                >
                <Button size="sm" disabled={!canApprove} onclick={() => void manage("approve", request.id)}
                  >Approve request</Button
                >
              {/snippet}
            </McpAppRow>
          {/each}
        </ul>
      {:else}
        <SettingsRow
          title="No pending requests"
          description="Start a connection in an external app to request access."
        />
      {/if}
    </SettingsGroup>
    <p class="sr-only" role="status">{pendingCount === 1 ? "1 pending request" : `${pendingCount} pending requests`}</p>
  {/if}

  <SettingsGroup title="Authorized apps">
    {#if status.applications.length}
      <ul role="list" class="divide-y divide-divider">
        {#each status.applications as app (app.id)}
          <McpAppRow
            name={app.clientName}
            clientId={app.clientId}
            redirectUri={app.redirectUri}
            createdAt={app.createdAtEpochMs}
            expiresAt={app.expiresAtEpochMs}
          >
            {#snippet actions()}
              <Button size="sm" {disabled} onclick={() => askToRevoke(app)}>Revoke access</Button>
            {/snippet}
          </McpAppRow>
        {/each}
      </ul>
    {:else}
      <SettingsRow title="No authorized apps" />
    {/if}
  </SettingsGroup>
</div>

<Dialog bind:open={revokeOpen} title="Revoke access?" dismissible={!revoking}>
  {#if selectedApp}
    {@const app = selectedApp}
    <div class="grid gap-3 text-sm/5">
      <p class="wrap-anywhere text-muted">
        <bdi>{app.clientName || "This app"}</bdi> must ask for approval to connect again. Canopy deletes the webhooks this
        app created with this authorization.
      </p>
      {#if revokeError}
        <McpProblem title={outcome.revoke.failed} detail={revokeError}>
          <p>Check that the authorization is still listed, then try again.</p>
        </McpProblem>
      {:else if !mayRevoke && !revoking}
        <p role="status" class="text-muted">This authorization has expired or was already revoked.</p>
      {/if}
      <DialogActions>
        <Button data-autofocus disabled={revoking} onclick={() => (revokeOpen = false)}>Cancel</Button>
        <Button
          variant="danger"
          disabled={disabled || !mayRevoke}
          loading={revoking}
          onclick={() => void manage("revoke", app.id)}>Revoke access</Button
        >
      </DialogActions>
    </div>
  {/if}
</Dialog>
