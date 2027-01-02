<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { safeFailureDetail } from "@canopy/domain";
  import { onMount } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { useConnectionRequest } from "#lib/features/network/connection-request.svelte.ts";
  import SettingsHeading from "#lib/features/settings/SettingsHeading.svelte";
  import { HttpError } from "#lib/shared/http.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import InsetList from "#lib/shared/ui/InsetList.svelte";
  import { toast } from "#lib/shared/ui/toast.svelte.ts";
  import { manageWebhooks, type WebhookChange } from "./api.ts";
  import WebhookDeliveries from "./WebhookDeliveries.svelte";
  import WebhookEditor from "./WebhookEditor.svelte";
  import WebhookProblem from "./WebhookProblem.svelte";
  import WebhookRow from "./WebhookRow.svelte";
  import WebhookSecret from "./WebhookSecret.svelte";

  let { gatewayScope, class: className }: { gatewayScope: string; class?: ClassValue } = $props();

  type Panel =
    | { action: "create"; webhook?: undefined }
    | { action: "edit" | "delete" | "rotate" | "logs"; webhook: ui.Webhook }
    | { action: "secret"; webhook: ui.Webhook; secret: string };

  let panel = $state.raw<Panel>();
  let confirmOpen = $state(false);
  let error = $state("");
  let rowError = $state<{ id: string; detail: string; testing: boolean }>();
  let busy = $state(false);
  let testing = $state("");
  let toggling = $state<{ id: string; enabled: boolean }>();
  let now = $state(Date.now());
  const controller = new AbortController();

  const request = useConnectionRequest<ui.Webhook[]>([], async () => {
    const response = await manageWebhooks(gatewayScope, { action: "list" }, controller.signal);

    return response.webhooks;
  });

  function refresh() {
    now = Date.now();

    if (!busy && !panel && !document.hidden) void request.reload();
  }

  onMount(() => {
    refresh();
    const timer = setInterval(refresh, 15_000);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);

    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  });

  function closePanel() {
    panel = undefined;
    error = "";
  }

  function show(next: Panel) {
    panel = next;
    error = "";
    rowError = undefined;
    confirmOpen = next.action === "rotate" || next.action === "delete";
  }

  function apply(change: WebhookChange, result: ui.ManageWebhooksResponse) {
    const { webhook, test, secret } = result;

    if (change.action === "delete") {
      request.set(request.data.filter((row) => row.id !== change.webhookId));
      toast("Webhook deleted");
    } else if (test) {
      request.set(request.data.map((row) => (row.id === change.webhookId ? { ...row, recentDelivery: test } : row)));
    } else if (webhook) {
      const updated = request.data.map((row) => (row.id === webhook.id ? webhook : row));

      if (change.action === "create") updated.push(webhook);
      request.set(updated);

      if (secret && !change.secret) {
        show({ action: "secret", webhook, secret });

        return;
      }

      if (panel) toast(change.action === "create" ? "Webhook added" : "Webhook updated");
    }

    closePanel();
  }

  async function change(input: WebhookChange) {
    if (busy) return;

    busy = true;
    error = "";
    rowError = undefined;

    if (input.action === "test" && input.webhookId) testing = input.webhookId;

    if (!panel && input.webhookId && input.enabled !== undefined)
      toggling = { id: input.webhookId, enabled: input.enabled };

    try {
      const response = await manageWebhooks(gatewayScope, input, controller.signal);

      if (!controller.signal.aborted) {
        now = Date.now();
        apply(input, response);
      }
    } catch (cause) {
      if (controller.signal.aborted) return;

      const detail =
        cause instanceof HttpError
          ? safeFailureDetail(cause.message, [input.url ?? "", input.secret ?? ""])
          : "The gateway did not respond. Check your connection and refresh webhooks.";

      if (panel) error = detail;
      else if (input.webhookId) rowError = { id: input.webhookId, detail, testing: input.action === "test" };

      // An interrupted write may have reached the gateway. Reconcile without replaying it.
      void request.reload();
    } finally {
      busy = false;
      testing = "";
      toggling = undefined;
    }
  }
</script>

<div class={["settings-stack", className]}>
  <SettingsHeading title="Webhooks" description="Send thread events to an HTTPS receiver.">
    {#snippet actions()}
      <IconButton
        label="Refresh webhooks"
        icon="arrow-path"
        disabled={busy || request.loading}
        spin={request.loading}
        onclick={() => {
          rowError = undefined;
          refresh();
        }}
      />
      <Button
        icon="plus"
        variant="primary"
        disabled={busy || !request.loaded || !!request.error}
        onclick={() => show({ action: "create" })}>Add webhook</Button
      >
    {/snippet}
  </SettingsHeading>
  {#if request.error}
    <WebhookProblem
      title={request.loaded ? "Webhooks may be out of date" : "Could not load webhooks"}
      advice="Check your connection, then refresh webhooks."
      detail={request.error}
    />
  {/if}
  {#if request.loaded}
    {#if request.data.length}
      <InsetList label="Webhooks">
        {#each request.data as webhook (webhook.id)}
          <WebhookRow
            {webhook}
            {now}
            disabled={busy || !!request.error}
            testing={testing === webhook.id}
            pendingEnabled={toggling?.id === webhook.id ? toggling.enabled : undefined}
            error={rowError?.id === webhook.id ? rowError : undefined}
            ontest={() => void change({ action: "test", webhookId: webhook.id })}
            ontoggle={(enabled) => void change({ action: "update", webhookId: webhook.id, enabled })}
            onshow={(action) => show({ action, webhook })}
          />
        {/each}
      </InsetList>
    {:else if !request.error}
      <div class="grid gap-1">
        <h2 class="font-semibold text-ink">No webhooks yet</h2>
        <p class="text-base/6 text-pretty text-muted sm:text-sm/6">
          Add a webhook to notify another app when a turn ends or a thread needs your input.
        </p>
      </div>
    {/if}
  {:else if !request.error}
    <p role="status" class="text-sm/5 text-muted">Loading webhooks…</p>
  {/if}
</div>

{#if panel?.action === "create" || panel?.action === "edit"}
  <WebhookEditor webhook={panel.webhook} saving={busy} {error} onsave={change} onclose={closePanel} />
{:else if panel?.action === "logs"}
  <WebhookDeliveries webhook={panel.webhook} {gatewayScope} onclose={closePanel} />
{:else if panel?.action === "secret"}
  <WebhookSecret webhook={panel.webhook} secret={panel.secret} onclose={closePanel} />
{:else if panel}
  {@const action = panel.action}
  {@const webhook = panel.webhook}
  {@const deleting = action === "delete"}
  {@const label = deleting ? "Delete webhook" : "Rotate secret"}
  <Dialog bind:open={confirmOpen} title="{label}?" dismissible={!busy} onexited={closePanel}>
    <div class="grid gap-4 text-base/6 sm:text-sm/6">
      <div class="grid gap-1">
        <p class="font-medium"><bdi>{webhook.name}</bdi> · {webhook.urlOrigin}</p>
        <p class="text-pretty text-muted">
          {deleting
            ? "This permanently deletes the webhook, queued deliveries and delivery logs. Threads stay in Canopy."
            : "Canopy replaces the current secret immediately and cancels queued deliveries. Update your receiver with the new secret."}
        </p>
      </div>
      {#if error}
        <WebhookProblem
          title={deleting ? "Could not delete webhook" : "Could not rotate secret"}
          advice="Refresh webhooks and check the current settings before trying again."
          detail={error}
        />
      {/if}
      <DialogActions>
        <Button data-autofocus disabled={busy} onclick={() => (confirmOpen = false)}>Cancel</Button>
        <Button
          variant="danger"
          icon={deleting ? "trash" : "arrow-path"}
          loading={busy}
          onclick={() => void change({ action, webhookId: webhook.id })}>{label}</Button
        >
      </DialogActions>
    </div>
  </Dialog>
{/if}
