<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { matchesTaskConnector, taskConnectorGranted } from "#lib/features/onboarding/task-access.ts";
  import SettingsTopics from "#lib/features/settings/SettingsTopics.svelte";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { botList } from "#lib/features/bots/bot-list.svelte.ts";
  import { onMount, untrack } from "svelte";
  import { afterNavigate } from "$app/navigation";
  import { create } from "@bufbuild/protobuf";
  import { connectors } from "@canopy/contracts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { useSettingsRoute } from "#lib/features/settings/settings-route.ts";
  import SettingsHeading from "#lib/features/settings/SettingsHeading.svelte";
  import ConnectorIcon from "#lib/features/connectors/ConnectorIcon.svelte";
  import ConnectAccountDialog from "#lib/features/connectors/ConnectAccountDialog.svelte";
  import AccountDetail from "#lib/features/connectors/AccountDetail.svelte";
  import MessengerConnections from "#lib/features/connectors/MessengerConnections.svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import InsetList from "#lib/shared/ui/InsetList.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";
  import { completeConnectorOAuth, listConnectors } from "#lib/features/connectors/api.ts";
  import { connectorHref, connectorTask } from "./connector-task.ts";
  import ConfigNotices from "#lib/features/computers/ConfigNotices.svelte";
  import ConnectionError from "#lib/features/connectors/ConnectionError.svelte";

  /**
   * Connected accounts of the Connectors view: add an account, manage tool accounts and who can use each, and the
   * Messaging accounts bots reply through. `listing`: the connectors and accounts as the route loaded them (`app:connectors`).
   * `?add=github` or `?add=custom` opens that connection, `?connection=` shows the result of a web sign-in.
   */
  let { listing }: { listing: connectors.ListConnectorsResponse } = $props();
  const settings = useSettings();
  const overview = useOverview();

  const projects = $derived(
    overview.ownProjects.flatMap(({ id, name, archivedAt, kind, color, imageBase64 }) =>
      !archivedAt && kind !== "scratch" ? [{ id, name, projectMark: { kind, color, imageBase64 } }] : [],
    ),
  );

  const route = useSettingsRoute();
  let catalog = $state(untrack(() => listing));
  const slack = $derived(catalog.types.find((entry) => entry.id === "slack"));
  const fromTask = $derived(connectorTask(route.url.searchParams));
  const messagingRequested = $derived(route.url.searchParams.get("messaging") === "1");

  let accounts = $state<connectors.ConnectorAccount[]>(untrack(() => listing.accounts));

  const visibleAccounts = $derived(accounts.filter((account) => account.connectorType !== "github_repository"));
  let reloading = false;
  let reloadAgain = false;
  const CONNECTORS_FALLBACK_MS = 30_000;

  // Connector grants use the shared bot list only while bot access controls are visible.
  $effect(() => (settings.moduleEnabled("bots") ? botList.use() : undefined));

  const bots = $derived(
    botList.list
      .filter((b) => !b.archived)
      .map((b) => ({
        id: b.id,
        name: b.configuration?.name ?? "Bot",
      })),
  );

  const unavailable = $derived(settings.moduleEnabled("bots") ? botList.unavailableComputers : []);
  const refreshing = $derived(settings.moduleEnabled("bots") ? botList.refreshingComputers : []);

  let selected = $state("");
  let connecting = $state(false);
  let oauthCompletion = $state<connectors.CompleteConnectorOAuthResponse>();
  let oauthError = $state<connectors.ConnectorError>();
  let notice = $state<string | null>(null);
  const type = $derived(catalog.types.find((t) => t.id === selected));

  function connect(id: string) {
    selected = id;
    connecting = true;
  }

  $effect(() => {
    const next = listing;
    catalog = next;
    accounts = next.accounts;
  });

  $effect(() => {
    const advanced = route.url.searchParams.get("add");

    if (
      (advanced === "github" || advanced === "custom" || advanced === "slack") &&
      catalog.types.some((entry) => entry.id === advanced)
    ) {
      void route.consumeQuery("add").then((consumed) => {
        if (consumed) connect(advanced);
      });
    }
  });

  // A web sign-in returns here with its result in `?connection=`, also on a page that is already open. Only a new
  // value replaces the notice, so a later result from the desktop bridge stays.
  const connection = $derived(route.url.searchParams.get("connection"));

  $effect(() => {
    const result = connection;

    untrack(() => {
      if (result) notice = result;

      if (result === "slack-bot-authorized") void route.selectTopic("#topic-messaging");
    });
  });

  // The desktop app opens this page when a sign-in returns: on start (the shell may mount this page after that
  // navigation finished) and on a navigation to the same URL when it is already open. The code comes over the
  // desktop bridge, never in the URL; taking it empties the bridge, so each result is completed once.
  async function takeDesktopOAuth() {
    const result = await window.canopyDesktop?.takeConnectorOAuth?.();

    if (result) await completeDesktopOAuth(result);
  }

  async function completeDesktopOAuth(result: Parameters<typeof completeConnectorOAuth>[0]) {
    const response = await completeConnectorOAuth(result).catch(() => undefined);

    oauthError = response?.failure;

    if (response?.account && !response.error) {
      if (response.slackMessaging) {
        notice = "slack-bot-authorized";

        // The sign-in may finish after the user left this page or opened Settings over it.
        if (mounted && route.url.pathname === "/connectors") void route.selectTopic("#topic-messaging");
        window.dispatchEvent(new Event("messenger-accounts-changed"));
      } else update(response.account, response.alreadyConnected);
      oauthCompletion = response;
    } else notice = "error";
  }

  let mounted = false;

  onMount(() => {
    mounted = true;
    void takeDesktopOAuth();

    return () => (mounted = false);
  });

  afterNavigate(() => void takeDesktopOAuth());

  function refreshAccounts() {
    if (document.visibilityState === "visible") void route.refresh("app:connectors");
  }

  async function reload() {
    if (reloading) {
      reloadAgain = true;

      return;
    }

    reloading = true;

    try {
      const result = await listConnectors();

      const completed = result.accounts.find(
        (next) =>
          next.status === "connected" &&
          accounts.some((previous) => previous.id === next.id && previous.status === "needs_reconnect"),
      );

      if (completed) oauthCompletion = create(connectors.CompleteConnectorOAuthResponseSchema, { account: completed });
      catalog = result;
      accounts = result.accounts;
    } finally {
      reloading = false;

      if (reloadAgain) {
        reloadAgain = false;
        void reload().catch(() => {});
      }
    }
  }

  // Accounts, grants and OAuth results from any client arrive as `connectorsChanged`. A gateway that does not
  // push them (older) gets one visible-page check every 30 s instead.
  onMount(() =>
    overview.subscribe((update) => {
      if (update.change.case === "connectorsChanged") void reload().catch(() => {});
    }),
  );

  onMount(() => {
    const timer = setInterval(() => {
      if (!document.hidden && !overview.pushed.has("connectors")) void reload().catch(() => {});
    }, CONNECTORS_FALLBACK_MS);

    return () => clearInterval(timer);
  });

  // Only resume after a local save grants the missing access. A background refresh must never navigate.
  function resumeTask(account: connectors.ConnectorAccount) {
    if (!mounted || page.shallow || page.url.pathname !== "/connectors" || !fromTask) return;

    const type = fromTask.connector;

    if (!type || !matchesTaskConnector(type, account.connectorType)) return;
    const projectId = fromTask.query.get("project");

    const target = overview.ownProjects.find((project) =>
      projectId ? project.id === projectId : project.kind === "scratch",
    );

    if (!target || !taskConnectorGranted(account, target)) return;

    if (accounts.some((old) => matchesTaskConnector(type, old.connectorType) && taskConnectorGranted(old, target)))
      return;
    void goto(fromTask.href, { replace: true });
  }

  function update(account: connectors.ConnectorAccount, alreadyConnected?: boolean) {
    resumeTask(account);
    notice = null;

    if (alreadyConnected !== undefined) notice = alreadyConnected ? "already-connected" : "connected";
    accounts = accounts.some((a) => a.id === account.id)
      ? accounts.map((a) => (a.id === account.id ? account : a))
      : [...accounts, account];
    window.dispatchEvent(new Event("connectors-changed"));
  }

  function remove(id: string) {
    notice = null;
    accounts = accounts.filter((a) => a.id !== id);
    window.dispatchEvent(new Event("connectors-changed"));
  }
</script>

<svelte:window onfocus={refreshAccounts} />
<svelte:document onvisibilitychange={refreshAccounts} />

<div class="settings-stack">
  <SettingsHeading title="Connectors" description="Connect your apps and choose who can use each account." />
  <ConfigNotices match={(n) => n.kind === "connector" || n.kind === "oauth_app"} onchange={() => void reload()} />
  {#if notice === "slack-bot-authorized"}<Alert>Slack Bot authorized.</Alert
    >{:else if notice === "already-connected"}<Alert>Already connected.</Alert>{:else if notice === "connected"}<Alert
      >Account connected. Manage access from the account menu.</Alert
    >{:else if notice === "error" && oauthError}<ConnectionError
      error={oauthError}
    />{:else if notice === "error"}<Alert tone="error"
      >Sign-in could not finish. Reconnect the account to try again.</Alert
    >{/if}
  <SettingsTopics
    label="Connector settings"
    defaultTopic={messagingRequested || notice === "slack-bot-authorized" ? "messaging" : undefined}
    topics={[
      { id: "accounts", label: "Tool accounts", content: toolAccounts },
      { id: "messaging", label: "Messaging", content: messaging, hidden: !settings.moduleEnabled("bots") },
    ]}
  />
</div>

{#snippet toolAccounts()}
  {#if settings.moduleEnabled("bots") && botList.error}
    <Alert tone="error"
      >Could not load bots for account access.
      {#snippet actions()}<Button size="sm" onclick={() => void botList.refresh()}>Retry</Button>{/snippet}
    </Alert>
  {/if}
  {#each unavailable as computer (computer.nodeId)}
    <Alert>
      {computer.unavailableReason}{computer.unavailableReason.endsWith(".") ? "" : "."} Its bot list may be incomplete.
    </Alert>
  {/each}
  {#each refreshing as computer (computer.nodeId)}
    <Alert>{computer.unavailableReason}</Alert>
  {/each}
  <section aria-label="Connect an app" class="@container grid min-w-0 gap-4">
    <h2 class="text-lg font-semibold text-balance">Add an account</h2>
    <div class="flex flex-wrap gap-2">
      {#each catalog.types as entry (entry.id)}
        {#if entry.id === "github"}
          <ButtonLink size="sm" href={connectorHref("/connectors/github#topic-connect")} class="max-w-full">
            <ConnectorIcon type={entry.id} class="shrink-0" /><span class="min-w-0 truncate">{entry.name}</span>
          </ButtonLink>
        {:else if entry.id !== "github_repository" && entry.id !== "slack"}<Button
            size="sm"
            data-guide={entry.id === "google" || entry.id === "microsoft" ? "account-mail" : undefined}
            onclick={() => connect(entry.id)}
            class="max-w-full"
            ><ConnectorIcon type={entry.id} class="shrink-0" /><span class="min-w-0 truncate">{entry.name}</span
            ></Button
          >{/if}
      {/each}
    </div>
    {#if slack}
      <dl
        class={[
          "grid gap-x-6 gap-y-3 text-base/6 text-pretty text-muted sm:text-sm/6",
          settings.moduleEnabled("bots") && "@xl:grid-cols-2",
        ]}
      >
        <div class="grid min-w-0 content-start gap-1">
          <dt>
            <Button
              size="sm"
              class="max-w-full"
              data-guide="account-slack"
              aria-describedby="slack-user-access"
              onclick={() => connect("slack")}
            >
              <ConnectorIcon type="slack" /><span class="min-w-0 truncate">{slack.name}</span>
            </Button>
          </dt>
          <dd id="slack-user-access">
            {#if settings.tipsEnabled}Ask for channel summaries.{/if}
            Agents with access can read and send messages as you.
          </dd>
        </div>
        {#if settings.moduleEnabled("bots")}
          <div class="grid min-w-0 content-start gap-1">
            <dt>
              <ButtonLink size="sm" aria-describedby="slack-bot-access" href={connectorHref("/connectors?messaging=1")}>
                <ConnectorIcon type="slack" />Slack Bot
              </ButtonLink>
            </dt>
            <dd id="slack-bot-access">Your bot replies in Slack under its own name.</dd>
          </div>
        {/if}
      </dl>
    {/if}
  </section>
  <section aria-label="Tool accounts" class="grid gap-4">
    <h2 class="text-lg font-semibold text-balance">
      {visibleAccounts.length ? "Tool accounts" : "No tool accounts yet"}
    </h2>
    {#if visibleAccounts.length}<InsetList label="Tool accounts">
        {#each visibleAccounts as account (account.id)}
          {@const entry = catalog.types.find((t) => t.id === account.connectorType)}
          {#if entry}<li>
              <AccountDetail
                {account}
                type={entry}
                {projects}
                projectsLoaded={overview.resyncs > 0}
                {bots}
                {oauthCompletion}
                onupdate={update}
                onremove={remove}
              />
            </li>{/if}
        {/each}
      </InsetList>
    {:else if settings.tipsEnabled && slack && !fromTask}
      <p class="text-base/6 text-pretty text-muted sm:text-sm/6">
        Find yesterday’s decisions and open questions in a Slack channel.
        <TextLink href="/explore?task=slack-summary">View example</TextLink>
      </p>
    {:else if settings.tipsEnabled || fromTask}
      <p class="text-base/6 text-pretty text-muted sm:text-sm/6">
        After you connect an account, choose who can use it in Edit access.
      </p>
    {/if}
  </section>
{/snippet}

{#snippet messaging()}
  <MessengerConnections
    canAddSlack={Boolean(slack)}
    slackUsers={accounts.filter((account) => account.connectorType === "slack")}
    {oauthCompletion}
  />
{/snippet}

{#if connecting && type}<ConnectAccountDialog bind:open={connecting} {type} {oauthCompletion} onsave={update} />{/if}
