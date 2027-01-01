<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { splitId } from "@canopy/domain/computers";
  import { useConnectorAccounts } from "#lib/features/connectors/accounts.svelte.ts";
  import { connectorLabel } from "#lib/features/connectors/api.ts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { taskConnectorGranted } from "#lib/features/onboarding/task-access.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import { useThreadPanel } from "../thread-panel.svelte.ts";

  let {
    thread,
    project,
    linked,
  }: {
    thread: ui.Thread | undefined;
    project: ui.Project | undefined;
    linked: boolean;
  } = $props();

  const overview = useOverview();
  const capabilities = useGatewayCapabilities();

  // GetThreadPanel routes a qualified thread id to its home computer. ListConnectors is always local.
  const unavailable = $derived.by(() => {
    if (linked && (!thread || !splitId(thread.id).node))
      return "Check account access in Canopy on the linked computer.";

    if (overview.connection !== "live") return "Reconnect to check account access.";

    if (capabilities?.supportsMethod(thread ? "GetThreadPanel" : "ListConnectors") === false)
      return "Update the gateway to check account access.";

    if (!thread && (!project || project.archivedAt)) return "Choose an active project to check account access.";

    return "";
  });

  const local = useConnectorAccounts(() => (!thread && !linked && !unavailable ? "all" : undefined));
  const panel = useThreadPanel(() => thread?.id ?? "");

  const access = $derived.by(() => {
    if (unavailable) return { notice: unavailable };

    if (thread) {
      if (panel.error) return { error: true };
      const data = panel.data;

      if (!data) return { notice: "Checking access…" };

      if (data.stale || data.unavailable) return { notice: "Reconnect to check account access." };

      return {
        accounts: data.connectors
          .filter((account) => account.granted && account.status === "connected")
          .map((account) => ({
            id: account.accountId,
            label: `${account.connectorName} · ${account.accountLabel}`,
            note: sessionNote(account.sessionState),
          })),
      };
    }

    if (local.error) return { error: true };

    if (local.loading || !project) return { notice: "Checking access…" };

    const scratch = project.kind === "scratch";

    if (local.accounts.some((account) => (scratch ? account.noProject : account.allProjects) === undefined))
      return { notice: "Update the gateway to check account access." };

    return {
      accounts: local.accounts
        .filter((account) => taskConnectorGranted(account, project))
        .map((account) => ({ id: account.id, label: connectorLabel(account, local.types), note: "" })),
    };
  });

  function sessionNote(state: string) {
    if (state === "pending") return "Available next turn";

    if (state === "failed" || state === "unavailable" || state === "pending_removal") return "Tools unavailable";

    return "";
  }

  function retry() {
    if (thread) void panel.reload().catch(() => {});
    else void local.reload();
  }
</script>

<section class="grid min-w-0 gap-0.5">
  <h3 class="font-medium text-ink">Tool accounts</h3>
  {#if access.error}
    <div class="flex items-center justify-between gap-2">
      <p role="status">Canopy couldn’t check account access.</p>
      <Button size="xs" variant="ghost" onclick={retry}>Retry</Button>
    </div>
  {:else if access.notice}
    <p role="status">{access.notice}</p>
  {:else if access.accounts?.length}
    <ul class="grid gap-1">
      {#each access.accounts as account (account.id)}
        <li>
          <bdi>{account.label}</bdi>
          {#if account.note}<span class="block text-ink">{account.note}</span>{/if}
        </li>
      {/each}
    </ul>
  {:else}
    <p>The agent can’t use any tool accounts here.</p>
  {/if}
  {#if project?.kind === "project"}
    {#if linked}
      <p>Check GitHub repository access on the linked computer.</p>
    {:else if capabilities?.supports("/connectors/github") !== false}
      <a href="/connectors/github" class="w-fit rounded-sm underline underline-offset-2 focus-ring hover:text-ink"
        >Review GitHub repository access</a
      >
    {/if}
  {/if}
</section>
