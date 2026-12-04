<script lang="ts">
  import { webDrafts } from "#lib/features/drafts/local.svelte.ts";
  import { connectWorkspace } from "#lib/features/workspace/workspace.svelte.ts";
  import WorkspaceExit from "#lib/features/workspace/WorkspaceExit.svelte";
  import { beforeNavigate, goto, onNavigate } from "$app/navigation";
  import { page } from "$app/state";
  import { onMount, onDestroy, untrack } from "svelte";
  import { threadCache } from "#lib/features/threads/thread-cache.ts";
  import { newThreadComposerFocus } from "#lib/features/threads/new-thread-composer-focus.ts";
  import { botCache } from "#lib/features/bots/cache.ts";
  import { botList } from "#lib/features/bots/bot-list.svelte.ts";
  import { updateCenter } from "#lib/features/workers/updates.svelte.ts";
  import { MediaQuery } from "svelte/reactivity";
  import AppSidebar from "#lib/features/navigation/AppSidebar.svelte";
  import UsageDialog from "#lib/features/usage/UsageDialog.svelte";
  import ActivityDialog from "#lib/features/activity/ActivityDialog.svelte";
  import { applyViewGeometry } from "#lib/features/settings/appearance.ts";
  import { appearanceState } from "#lib/features/settings/appearance-state.svelte.ts";
  import { SettingsState, provideSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { isSettingsRoute } from "#lib/features/settings/settings-route.ts";
  import SettingsOverlay from "#lib/features/settings/SettingsOverlay.svelte";
  import { settingsOverlay } from "#lib/features/settings/settings-overlay.svelte.ts";
  import { followHabitSuggestions, supportsHabits } from "#lib/features/memory/habit-suggestions.svelte.ts";
  import { moduleRedirect, sectionMemory } from "#lib/features/navigation/sections.svelte.ts";
  import { provideShell } from "#lib/features/navigation/shell.ts";
  import SidebarColumn from "#lib/features/navigation/SidebarColumn.svelte";
  import { SidebarLayout } from "#lib/features/navigation/sidebar-layout.svelte.ts";
  import { appCommands } from "#lib/features/commands/app-commands.ts";
  import { PaletteState, providePalette } from "#lib/features/commands/commands.svelte.ts";
  import CommandPalette from "#lib/features/commands/CommandPalette.svelte";
  import AddProjectDialog from "#lib/features/projects/add/AddProjectDialog.svelte";
  import { AddProjectState, provideAddProject } from "#lib/features/projects/add/add-project.svelte.ts";
  import { CommandRegistry, provideCommands } from "#lib/features/commands/registry.ts";
  import { OverviewState, provideOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { ModelCatalogState, provideModelCatalog } from "#lib/features/models/model-catalog.svelte.ts";
  import { OverviewInvalidation } from "@canopy/domain/shared-query-events";
  import { queries } from "#lib/shared/queries.svelte.ts";
  import { bffReadKey } from "#lib/shared/bff-reads.ts";
  import { objectOf, str } from "#lib/shared/json.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Drawer from "#lib/shared/ui/Drawer.svelte";
  import Toaster from "#lib/shared/ui/Toaster.svelte";
  import FileDownloads from "#lib/features/files/FileDownloads.svelte";
  import BotSettingsHost from "#lib/features/bots/settings/BotSettingsHost.svelte";
  import BotMoveHost from "#lib/features/bots/components/BotMoveHost.svelte";
  import UpdateBanner from "#lib/shared/ui/UpdateBanner.svelte";
  import WebVersionBanner from "./WebVersionBanner.svelte";
  import Skeleton from "#lib/shared/ui/Skeleton.svelte";
  import GatewayUnavailable from "#lib/shared/ui/GatewayUnavailable.svelte";
  import MigrationRecoveryLink from "#lib/features/desktop/migration/MigrationRecoveryLink.svelte";
  import type { Snippet } from "svelte";
  import { ThreadActions, provideThreadActions } from "#lib/features/threads/thread-actions.svelte.ts";
  import ThreadActionDialogs from "#lib/features/threads/components/ThreadActionDialogs.svelte";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import GatewayCompatibility from "#lib/features/desktop/GatewayCompatibility.svelte";
  import { useDesktopStatus } from "#lib/features/desktop/desktop-status.svelte.ts";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import { keybindings } from "#lib/features/commands/keybindings.svelte.ts";
  import { legacyDeviceView } from "@canopy/client-state/device-view";
  import { watchNotifications } from "#lib/features/notifications/watch.svelte.ts";
  import { watchActivityNotch } from "#lib/features/desktop/activity-notch.svelte.ts";
  import WhatsNewHost from "#lib/features/updates/WhatsNewHost.svelte";
  import { threadWarmSet } from "@canopy/client-state/thread-warm-set";
  import { sidebarThreads } from "@canopy/client-state/sidebar-threads";
  import { expandProjectIds } from "@canopy/domain/projects";
  import { receiveThreadHeads } from "#lib/features/threads/warming.ts";
  import FirstRunIntro from "#lib/features/onboarding/FirstRunIntro.svelte";
  import { firstRunView } from "#lib/features/onboarding/first-run.ts";
  import { connectRecentThreadProject } from "#lib/features/projects/recent-thread-project.ts";
  import { forgetWorkspaceRefs } from "#lib/features/worktrees/refs-cache.ts";
  import { pluginInstallations } from "#lib/features/plugins/installation/state.svelte.ts";
  import PluginPoint from "#lib/features/plugins/host/PluginPoint.svelte";
  import PluginLayers from "#lib/features/plugins/host/PluginLayers.svelte";
  import PluginInputHost from "#lib/features/plugins/host/PluginInputHost.svelte";
  import DesktopPluginWidgets from "#lib/features/plugins/host/DesktopPluginWidgets.svelte";
  import { pluginCommands } from "#lib/features/plugins/host/input.svelte.ts";
  import { providePluginActivity } from "#lib/features/plugins/host/activity.svelte.ts";

  let { children }: { children: Snippet } = $props();
  let usageOpen = $state(false);
  let activityOpen = $state(false);

  function openUsage() {
    menuOpen = false;
    usageOpen = true;
  }

  function openActivity() {
    menuOpen = false;
    activityOpen = true;
  }

  onDestroy(() => {
    threadCache.clear();
    botCache.clear();
  });

  onMount(() => {
    const clear = () => {
      threadCache.clear();
      botCache.clear();
    };

    window.addEventListener("pagehide", clear);

    return () => window.removeEventListener("pagehide", clear);
  });

  // SAFETY: the root layout provides gateway capabilities before mounting the shell.
  const capabilities = useGatewayCapabilities()!;
  const desktop = useDesktopStatus();

  // One overview per tab. Its first SSE connection fetches the current state, then follows changes.
  const overview = new OverviewState(undefined);

  provideOverview(overview);

  const settings = new SettingsState();

  provideSettings(settings);

  providePluginActivity(overview, settings, capabilities);

  const redirect = $derived(settings.loaded ? moduleRedirect(page.url, settings.enabledModules) : undefined);
  const threadsEnabled = $derived(settings.loaded && settings.moduleEnabled("threads"));
  const botsEnabled = $derived(settings.loaded && settings.moduleEnabled("bots"));
  const firstRun = $derived(firstRunView(page.url, overview, capabilities));
  const showIntroduction = $derived(threadsEnabled && firstRun === "intro");
  const setupRoute = $derived(page.url.pathname === "/setup" || page.url.pathname.startsWith("/setup/"));

  const initialGatewayUnavailable = $derived(
    overview.resyncs === 0 &&
      (overview.connection === "unavailable" ||
        (overview.connection === "reconnecting" && capabilities.state === "unavailable")),
  );

  const focused = $derived(
    !page.error && (setupRoute || showIntroduction || (firstRun === "loading" && !initialGatewayUnavailable)),
  );

  const pluginsVisible = $derived(
    !focused && !page.error && !capabilities.incompatible && overview.connection === "live",
  );

  $effect(() => {
    void overview.resyncs;
    const connected = overview.connection === "live" && capabilities.state === "ready";
    const previousScope = capabilities.clientPreferencesScope;

    if (!connected || !previousScope) return;
    let cancelled = false;
    let disconnect: (() => void) | undefined;

    // Desktop can replace the BFF target on the same origin. Use a scope read after the stream reconnects.
    untrack(() => {
      void capabilities.freshClientPreferencesScope().then((scope) => {
        if (!cancelled && overview.connection === "live" && scope) disconnect = pluginInstallations.init(scope);
      });
    });

    return () => {
      cancelled = true;
      disconnect?.();
    };
  });

  $effect(() => {
    // A settings overlay may have just disabled its background page. Keep it open until the user leaves it.
    const target = redirect;

    if (target && !page.shallow && !capabilities.incompatible) untrack(() => void goto(target, { replace: true }));
  });

  const warmIds = $derived(
    threadWarmSet(
      [...overview.threads.values()],
      settings.sidebar.pinnedThreadIds,
      sidebarThreads(
        [...overview.threads.values()],
        {
          ...settings.sidebar,
          projectIds: expandProjectIds(settings.sidebar.projectIds, overview.projectChoices),
          workerIds: capabilities.archiveWorkerFilter ? devicePreferences.view.workerIds : [],
        },
        overview.warmQuery,
        (id) => overview.project(id)?.name ?? "",
      ).roots.map((thread) => thread.id),
    ),
  );

  const activeId = $derived(threadsEnabled ? (page.params.threadId ?? "") : "");

  const headIds = $derived(
    threadsEnabled ? [...new Set([activeId, ...warmIds])].filter(Boolean).slice(0, 32).sort().join(",") : "",
  );

  // The selection follows navigation on the open stream; it is set first so the stream opens with it.
  $effect(() => {
    const ids = headIds;
    const active = activeId;

    untrack(() => overview.select(ids, active));
  });

  $effect(() => untrack(() => overview.connect()));

  $effect(() =>
    overview.subscribe((update) => {
      if (update.change.case === "threadHeads") {
        receiveThreadHeads(update.change.value.heads);
      }
    }),
  );

  let ready = $state(false);

  const showGatewayUnavailable = $derived(
    initialGatewayUnavailable && !page.error && !capabilities.incompatible && capabilities.supports(page.url.pathname),
  );

  $effect(() => {
    const scope = capabilities.clientPreferencesScope;

    if (scope)
      return untrack(() => {
        const offView = devicePreferences.connectView(scope);
        const offWorkspace = connectWorkspace(scope);

        return () => {
          offView();
          offWorkspace();
        };
      });
  });

  $effect(() => {
    const scope = capabilities.clientPreferencesScope;

    if (scope)
      untrack(() => {
        connectRecentThreadProject(scope);
        webDrafts.connect(scope);
      });
  });

  $effect(() => {
    void capabilities.clientPreferencesScope;

    if (settings.loaded && devicePreferences.viewLoaded)
      untrack(() => devicePreferences.initializeView(legacyDeviceView(settings.user)));
  });

  $effect(() => {
    if (settings.loaded && appearanceState.connected) appearanceState.initialize(settings.user.appearance);
  });

  onMount(() => keybindings.connect());

  onMount(() => watchNotifications(overview, settings, () => page.url.pathname));

  onMount(() => watchActivityNotch(overview, settings, capabilities));

  const threadActions = new ThreadActions(overview, settings, () => page.params.threadId);

  provideThreadActions(threadActions);

  $effect(() => overview.subscribe((update) => settings.apply(update)));

  // Model catalogs: new ones arrive through the stream; after a gap they reload.
  const models = new ModelCatalogState(undefined);

  provideModelCatalog(models);

  $effect(() => overview.subscribe((update) => models.apply(update)));

  // The shared bot list and update center follow pushed changes instead of polling.
  $effect(() => (botsEnabled ? botList.follow(overview) : undefined));

  $effect(() => updateCenter.follow(overview, capabilities));

  // connect() negotiates initially; genuine stream gaps renegotiate after recovery.
  $effect(() => {
    const resyncs = overview.resyncs;

    if (resyncs > 1 || overview.connection === "unavailable" || (resyncs > 0 && overview.connection !== "live"))
      untrack(() => void capabilities.reload());
  });

  // Shared reads (worker records, agent environment, …) follow the stream's events and its gaps.
  const invalidation = new OverviewInvalidation(queries, bffReadKey);

  $effect(() =>
    overview.subscribe((update) => {
      invalidation.apply(update);

      if (update.change.case === "workerRecordsChanged") forgetWorkspaceRefs();
    }),
  );

  $effect(() => {
    const resyncs = overview.resyncs;

    if (resyncs > 0) untrack(() => invalidation.synced(overview.workers, overview.threads.values(), resyncs > 1));
  });

  followHabitSuggestions(
    overview,
    () => supportsHabits(capabilities),
    () => page.shallow?.url.pathname ?? settingsOverlay.bridging?.url.pathname ?? page.url.pathname,
  );

  $effect(() => {
    if (overview.resyncs > 0)
      void models
        .reload()
        .catch(() => {})
        .then(() => (ready = true));
  });

  $effect(() => applyViewGeometry(devicePreferences.view));

  onMount(() => document.getElementById("canopy-boot")?.remove());

  // Desktop geometry belongs to this browser profile or desktop shell.
  const sidebar = new SidebarLayout();

  $effect(() => () => sidebar.flush());

  let menuOpen = $state(false);

  // One sidebar at a time: the column from `lg` (it is max-lg:hidden), the drawer below. Mounting both made every
  // list in it (threads, archived pages, …) load twice.
  const wide = new MediaQuery("(min-width: 64rem)");

  $effect(() => {
    if (wide.current || focused) menuOpen = false;
  });

  provideShell({
    openMenu: () => (menuOpen = true),
    sidebar,
    get workspaceWidth() {
      return (sidebar.viewport ?? 0) - (!focused && wide.current ? sidebar.target : 0);
    },
  });

  // Close the menu as a navigation starts: Settings then opens over the page (focus returns to the menu button).
  beforeNavigate(() => (menuOpen = false));

  onNavigate((navigation) => {
    const activation =
      navigation.type === "link" && navigation.to?.route.id === "/threads/new" ? navigation.event : undefined;

    newThreadComposerFocus.navigate(activation, navigation.complete);

    // A link clicked during an in-flight navigation can skip beforeNavigate.
    if (newThreadComposerFocus.fromSidebar) menuOpen = false;
  });

  // Command palette (Mod+K): the app's commands here, pages add their own (contributeCommands).
  const commands = new CommandRegistry();

  provideCommands(commands);

  const palette = new PaletteState();

  providePalette(palette);

  const addProject = new AddProjectState();

  provideAddProject(addProject);

  const currentProjectId = $derived.by(() => {
    const { threadId, projectId } = page.params;

    if (!threadId) return projectId;

    const thread = overview.threads.get(threadId);

    if (thread) return thread.projectId;

    // A directly opened archived thread may only be in the route data.
    const loaded = objectOf(page.data.thread);

    return loaded["id"] === threadId ? str(loaded["projectId"]) || undefined : undefined;
  });

  commands.add(
    appCommands({
      overview,
      settings,
      sidebar,
      threadActions,
      capabilities,
      addProject,
      openMenu: () => (menuOpen = true),
      currentThreadId: () => page.params.threadId,
      currentProjectId: () =>
        currentProjectId ??
        (page.url.pathname === "/threads/new" ? page.url.searchParams.get("project") : undefined) ??
        undefined,
    }),
  );

  commands.add(() => (pluginsVisible ? pluginCommands(overview, () => capabilities.clientPreferencesScope) : []));

  $effect(() => {
    if (settings.loaded && !redirect) sectionMemory.visit(page.url);
  });
</script>

<svelte:window bind:innerWidth={sidebar.viewport} />
{#if threadsEnabled}<ThreadActionDialogs />{/if}

<!-- `data-sidebar`: whether the sidebar clears the page header from the native window controls. While the column
     eases (`data-sidebar-settling`), the header's clearance eases with it (layout.css), so the toggle never jumps.
     The collapse drives the column's live width, `--sidebar-extent` (layout.css, motion.css `t-sidebar`), which the
     column and the thread's chat column ease in the same frame.
     The shell fills the window and clips: only its own panes scroll, so nothing inside (a live region, an easing
     panel) can give the window a page scrollbar. -->
<div
  class="t-sidebar-shell relative isolate flex h-[calc(100dvh-var(--settings-theme-preview-height,0px))] overflow-clip bg-canvas text-ink"
  data-sidebar={!focused && wide.current && !sidebar.collapsed ? "shown" : "hidden"}
  data-sidebar-collapsed={focused || sidebar.collapsed || undefined}
  data-sidebar-settling={sidebar.settling || undefined}
>
  {#if pluginsVisible}<PluginLayers target="app.window" position="belowContent" />{/if}
  {#if !focused}
    <SidebarColumn {sidebar}>
      {#if wide.current}<AppSidebar
          currentThreadId={page.params.threadId}
          {currentProjectId}
          onOpenUsage={openUsage}
          onOpenActivity={openActivity}
        />{/if}
    </SidebarColumn>
    <Drawer bind:open={menuOpen} label="Navigation">
      {#if !wide.current}<AppSidebar
          currentThreadId={page.params.threadId}
          {currentProjectId}
          onOpenUsage={openUsage}
          onOpenActivity={openActivity}
        />{/if}
    </Drawer>
  {/if}

  <div
    class="app-content-pane relative flex min-h-0 min-w-0 flex-1 flex-col"
    data-window-offset={!ready || firstRun === "loading" || Boolean(page.error) || undefined}
  >
    {#if pluginsVisible}<PluginLayers target="app.content" position="belowContent" />{/if}
    {#if !ready || firstRun === "loading" || page.error}
      <!-- Keep banners, loading and error content below a static native title strip. -->
      <div class="hidden h-12 shrink-0 desktop:block" data-window-drag></div>
    {/if}
    {#if overview.connection === "unavailable" && !showGatewayUnavailable}
      <div class="absolute inset-x-0 top-12 z-10 bg-surface">
        <Alert tone="warning" banner>
          The gateway is not responding. {overview.resyncs > 0 ? "Showing the last known state. " : ""}Retrying
          automatically.
          {#if desktop.remoteAddress}
            <div class="mt-2">
              <Button size="sm" onclick={() => window.canopyDesktop?.openSettings()}>Edit gateway address</Button>
            </div>
          {/if}
          <div class="mt-2 empty:hidden"><MigrationRecoveryLink /></div>
        </Alert>
      </div>
    {/if}
    <main class="flex min-h-0 flex-1 flex-col">
      <!-- A settings page loaded on its own shows in the settings dialog, until it goes over the new thread. -->
      {#if capabilities.incompatible}
        <GatewayCompatibility message={capabilities.message} />
      {:else if !capabilities.supports(page.url.pathname)}
        <GatewayCompatibility message={capabilities.unavailableMessage(page.url.pathname)} desktopActions={false} />
      {:else if showGatewayUnavailable}
        <GatewayUnavailable retry={() => location.reload()}>
          {#snippet actions()}
            {#if window.canopyDesktop}
              <Button onclick={() => window.canopyDesktop?.openSettings()}>
                {desktop.remoteAddress ? "Edit gateway address" : "Open desktop settings"}
              </Button>
            {/if}
            <MigrationRecoveryLink />
          {/snippet}
        </GatewayUnavailable>
      {:else if ((!ready || firstRun === "loading") && !page.error) || redirect}
        <div class="flex h-full flex-col gap-4 p-6" role="status" aria-label="Loading application">
          <Skeleton class="h-6 w-44" />
          <div class="m-auto flex w-full max-w-(--chat-width) flex-col gap-4">
            <Skeleton class="h-8 w-64" /><Skeleton class="h-32 w-full" />
          </div>
        </div>
      {:else if showIntroduction && !page.error}
        <FirstRunIntro />
      {:else if !isSettingsRoute(page.route.id) || page.error}
        <PluginPoint
          target="app.content"
          model={{ route: page.route.id ?? "" }}
          instance={page.url.pathname}
          enabled={pluginsVisible}
          preserveOriginal
        >
          <div class="min-h-0 flex-1">{@render children()}</div>
        </PluginPoint>
      {/if}
    </main>
    {#if !focused}<WhatsNewHost />{/if}
    {#if pluginsVisible}<PluginLayers target="app.content" position="aboveContent" />{/if}
  </div>
  {#if pluginsVisible}<PluginLayers target="app.window" position="aboveContent" />{/if}
</div>
{#if pluginsVisible}<PluginInputHost />{/if}
<DesktopPluginWidgets enabled={pluginsVisible} />
<SettingsOverlay route={children} focused={focused && (setupRoute || showIntroduction)} />
{#if settings.loaded}{#key threadsEnabled}<CommandPalette registry={commands} {palette} />{/key}{/if}
{#if ready && threadsEnabled && !capabilities.incompatible}<AddProjectDialog state={addProject} />{/if}
<Toaster>
  <UpdateBanner />
  <WebVersionBanner />
  <FileDownloads />
</Toaster>
{#if botsEnabled}<BotSettingsHost />
  {#if capabilities.linkedComputers}<BotMoveHost />{/if}
{/if}
<WorkspaceExit />
<UsageDialog bind:open={usageOpen} />
{#key capabilities.clientPreferencesScope}
  <ActivityDialog bind:open={activityOpen} />
{/key}

<style>
  .app-content-pane:has(> :global([data-plugin-layer-placement])) {
    isolation: isolate;
  }
  .app-content-pane:has(> :global([data-plugin-layer-placement="belowContent"] canvas))
    :global([data-plugin-content-background]) {
    background-color: transparent;
  }
</style>
