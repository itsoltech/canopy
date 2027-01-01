<script lang="ts">
  import WorkspaceExit from "#lib/features/workspace/WorkspaceExit.svelte";
  import { beforeNavigate, goto, onNavigate } from "$app/navigation";
  import { page } from "$app/state";
  import { onMount, onDestroy, untrack } from "svelte";
  import { threadCache } from "#lib/features/threads/thread-cache.ts";
  import { newThreadVoice } from "#lib/features/threads/new-thread-voice.svelte.ts";
  import { newThreadComposerFocus } from "#lib/features/threads/new-thread-composer-focus.ts";
  import { botCache } from "#lib/features/bots/cache.ts";
  import { MediaQuery } from "svelte/reactivity";
  import ShellNavigation from "#lib/features/navigation/ShellNavigation.svelte";
  import Guide from "#lib/features/explore/Guide.svelte";
  import UsageDialog from "#lib/features/usage/UsageDialog.svelte";
  import DecisionsDialog from "#lib/features/decisions/DecisionsDialog.svelte";
  import ActivityDialog from "#lib/features/activity/ActivityDialog.svelte";
  import { applyViewGeometry } from "#lib/features/settings/appearance.ts";
  import { SettingsState, provideSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { isSettingsRoute, movedSettingsHref } from "#lib/features/settings/settings-route.ts";
  import SettingsOverlay from "#lib/features/settings/SettingsOverlay.svelte";
  import { settingsOverlay } from "#lib/features/settings/settings-overlay.svelte.ts";
  import { followHabitSuggestions, supportsHabits } from "#lib/features/memory/habit-suggestions.svelte.ts";
  import { moduleRedirect } from "#lib/features/navigation/sections.svelte.ts";
  import { ShellView } from "#lib/features/navigation/shell-view.svelte.ts";
  import {
    connectClientPreferences,
    connectPluginInstallations,
    followOverview,
  } from "#lib/features/navigation/shell-connections.svelte.ts";
  import { provideShell } from "#lib/features/navigation/shell.ts";
  import { SidebarLayout } from "#lib/features/navigation/sidebar-layout.svelte.ts";
  import { appCommands } from "#lib/features/commands/app-commands.ts";
  import { PaletteState, providePalette } from "#lib/features/commands/commands.svelte.ts";
  import CommandPalette from "#lib/features/commands/CommandPalette.svelte";
  import AddProjectDialog from "#lib/features/projects/add/AddProjectDialog.svelte";
  import { AddProjectState, provideAddProject } from "#lib/features/projects/add/add-project.svelte.ts";
  import { CommandRegistry, provideCommands } from "#lib/features/commands/registry.ts";
  import { OverviewState, provideOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { ModelCatalogState, provideModelCatalog } from "#lib/features/models/model-catalog.svelte.ts";
  import { objectOf, str } from "#lib/shared/json.ts";
  import GatewayConnectionBanner from "./GatewayConnectionBanner.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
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
  import { availableTools } from "#lib/features/settings/optional-tools.ts";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import { keybindings } from "#lib/features/commands/keybindings.svelte.ts";
  import { watchNotifications } from "#lib/features/notifications/watch.svelte.ts";
  import { connectStreamDeck } from "#lib/features/desktop/stream-deck.ts";
  import { watchActivityNotch } from "#lib/features/desktop/activity-notch.svelte.ts";
  import WhatsNewHost from "#lib/features/updates/WhatsNewHost.svelte";
  import { threadWarmSet } from "@canopy/client-state/thread-warm-set";
  import { sidebarThreads } from "@canopy/client-state/sidebar-threads";
  import { expandProjectIds } from "@canopy/domain/projects";
  import { receiveThreadHeads } from "#lib/features/threads/warming.ts";
  import FirstRunIntro from "#lib/features/onboarding/FirstRunIntro.svelte";
  import { firstRunView } from "#lib/features/onboarding/first-run.ts";
  import PluginPoint from "#lib/features/plugins/host/PluginPoint.svelte";
  import PluginLayers from "#lib/features/plugins/host/PluginLayers.svelte";
  import PluginInputHost from "#lib/features/plugins/host/PluginInputHost.svelte";
  import DesktopPluginWidgets from "#lib/features/plugins/host/DesktopPluginWidgets.svelte";
  import { pluginCommands } from "#lib/features/plugins/host/input.svelte.ts";
  import { providePluginActivity } from "#lib/features/plugins/host/activity.svelte.ts";

  let { children }: { children: Snippet } = $props();
  let usageOpen = $state(false);
  let decisions = $state<ReturnType<typeof DecisionsDialog>>();
  let activity = $state<ReturnType<typeof ActivityDialog>>();

  function openUsage() {
    menuOpen = false;
    usageOpen = true;
  }

  onDestroy(() => {
    newThreadVoice.cancel();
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

  // A former Settings page goes to its view first, before any module redirect (Projects needs no module).
  const redirect = $derived(
    movedSettingsHref(page.url) ?? (settings.loaded ? moduleRedirect(page.url, settings.enabledModules) : undefined),
  );

  const threadsEnabled = $derived(settings.loaded && settings.moduleEnabled("threads"));
  const botsEnabled = $derived(settings.loaded && settings.moduleEnabled("bots"));
  const tools = $derived(availableTools(settings, capabilities));

  const firstRun = $derived(
    settings.loaded && !settings.tipsEnabled ? "app" : firstRunView(page.url, overview, capabilities),
  );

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

  connectPluginInstallations(overview, capabilities);

  $effect(() => {
    // A settings overlay may have just disabled its background page. Keep it open until the user leaves it.
    const target = redirect;

    if (target && !page.shallow && !capabilities.incompatible) untrack(() => void goto(target, { replace: true }));
  });

  const warmIds = $derived.by(() => {
    const filtered = sidebarThreads(
      overview.threads,
      {
        ...settings.sidebar,
        projectIds: expandProjectIds(settings.sidebar.projectIds, overview.projectChoices),
        workerIds: capabilities.archiveWorkerFilter ? devicePreferences.view.workerIds : [],
        includeAutoresearch: devicePreferences.view.includeAutoresearch,
      },
      overview.warmQuery,
      (id) => overview.project(id)?.name ?? "",
    );

    return threadWarmSet(
      [...filtered.byId.values()],
      settings.sidebar.pinnedThreadIds,
      filtered.roots.map((thread) => thread.id),
    );
  });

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

  const showBannerInConversation = $derived(
    ready &&
      firstRun !== "loading" &&
      !page.error &&
      !redirect &&
      !showIntroduction &&
      !capabilities.incompatible &&
      capabilities.supports(page.url.pathname) &&
      ["/threads/[threadId]", "/bots/[botId]", "/bots/[botId]/exchanges/[exchangeId]", "/bots/rooms/[roomId]"].includes(
        page.route.id ?? "",
      ),
  );

  connectClientPreferences(capabilities, settings);

  onMount(() => keybindings.connect());

  onMount(() => watchNotifications(overview, settings, () => page.url));

  onMount(() => watchActivityNotch(overview, settings, capabilities));

  const threadActions = new ThreadActions(overview, settings, () => page.params.threadId);

  provideThreadActions(threadActions);

  // Model catalogs: new ones arrive through the stream; after a gap they reload.
  const models = new ModelCatalogState(undefined);

  provideModelCatalog(models);

  followOverview({ overview, settings, models, capabilities, botsEnabled: () => botsEnabled });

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

  // The rail and sidebar are columns from `lg`; below it they share the drawer.
  const wide = new MediaQuery("(min-width: 64rem)");

  const shellView = new ShellView({
    url: () => page.url,
    error: () => Boolean(page.error),
    redirecting: () => Boolean(redirect),
    focused: () => focused,
    wide: () => wide.current,
    settings,
    sidebar,
  });

  $effect(() => {
    if (wide.current || focused) menuOpen = false;
  });

  provideShell({
    get openActivity() {
      return activity?.show;
    },
    get openDecisions() {
      return decisions?.show;
    },
    openMenu: () => (menuOpen = true),
    sidebar,
    get sidebarHidden() {
      return wide.current ? !shellView.sidebarShown : !menuOpen;
    },
    get workspaceWidth() {
      return shellView.workspaceWidth;
    },
    get view() {
      return shellView.view;
    },
    get hasSidebar() {
      return shellView.hasSidebar;
    },
  });

  // Close the menu as a navigation starts: Settings then opens over the page (focus returns to the menu button).
  // A drawer rail item that opens a view with a sidebar keeps it open to show that sidebar.
  beforeNavigate((navigation) => {
    if (!shellView.keepsDrawer(navigation)) menuOpen = false;
  });

  onNavigate((navigation) => {
    const activation =
      navigation.type === "link" && navigation.to?.route.id === "/threads/new" ? navigation.event : undefined;

    newThreadVoice.navigate(navigation);
    newThreadComposerFocus.navigate(activation, navigation.complete);

    // A link clicked during an in-flight navigation can skip beforeNavigate.
    if (!shellView.keepsDrawer(navigation) || newThreadComposerFocus.fromSidebar) menuOpen = false;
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

  const selectedProject = () =>
    currentProjectId ??
    (page.url.pathname === "/threads/new" ? page.url.searchParams.get("project") : undefined) ??
    undefined;

  onMount(() =>
    connectStreamDeck({
      overview,
      settings,
      gateway: capabilities,
      project: selectedProject,
      commands: () => palette.show(),
      calendar: () => activity?.show,
      decisions: () => decisions?.show,
      usage: openUsage,
    }),
  );

  commands.add(
    appCommands({
      overview,
      settings,
      sidebar,
      shellView,
      threadActions,
      capabilities,
      addProject,
      openMenu: () => (menuOpen = true),
      currentThreadId: () => page.params.threadId,
      currentProjectId: selectedProject,
    }),
  );

  commands.add(() => (pluginsVisible ? pluginCommands(overview, () => capabilities.clientPreferencesScope) : []));
</script>

<svelte:window bind:innerWidth={sidebar.viewport} />
{#if threadsEnabled}<ThreadActionDialogs />{/if}

<!-- `data-sidebar`: whether the sidebar clears the page header from the native window controls. While the column
     eases (`data-sidebar-settling`), the header's clearance eases with it (layout.css), so the toggle never jumps.
     The collapse drives the column's live width, `--sidebar-extent` (layout.css, motion.css `t-sidebar`), which the
     column and the thread's chat column ease in the same frame. A view without a sidebar counts as collapsed.
     `--rail-width`: the navigation rail's column from `lg`, 0 below it and on focused pages; the chat column and the
     macOS title bar clearance subtract it (layout.css).
     The shell fills the window and clips: only its own panes scroll, so nothing inside (a live region, an easing
     panel) can give the window a page scrollbar. -->
<div
  class="t-sidebar-shell relative isolate flex h-[calc(100dvh-var(--settings-theme-preview-height,0px))] overflow-clip bg-canvas text-ink"
  data-sidebar={shellView.sidebarShown ? "shown" : "hidden"}
  data-sidebar-collapsed={shellView.sidebarCollapsed || undefined}
  data-sidebar-settling={sidebar.settling || undefined}
  style:--rail-width={`${shellView.railWidth}px`}
>
  {#if pluginsVisible}<PluginLayers target="app.window" position="belowContent" />{/if}
  {#if !focused}
    <ShellNavigation
      shell={shellView}
      {sidebar}
      wide={wide.current}
      bind:menuOpen
      currentThreadId={page.params.threadId}
      {currentProjectId}
      onOpenUsage={openUsage}
    />
  {/if}

  <div
    class="app-content-pane relative flex min-h-0 min-w-0 flex-1 flex-col"
    data-window-offset={!ready || firstRun === "loading" || Boolean(page.error) || undefined}
  >
    {#if pluginsVisible}<PluginLayers target="app.content" position="belowContent" />{/if}
    {#if !ready || firstRun === "loading" || page.error}
      <!-- Keep banners, loading and error content below a static native title strip. -->
      <div class="hidden h-(--app-bar-height) shrink-0 desktop:block" data-window-drag></div>
    {/if}
    {#if overview.connection === "unavailable" && !showGatewayUnavailable && !showBannerInConversation}
      <div class="absolute inset-x-0 top-[max(var(--app-bar-height),var(--window-titlebar-height,0px))] z-10">
        <GatewayConnectionBanner />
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
          <Guide class="min-h-0 flex-1">{@render children()}</Guide>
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
{#if ready && !capabilities.incompatible}<AddProjectDialog state={addProject} />{/if}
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
  {#if settings.loaded && tools.showDecisions && devicePreferences.values.showDecisions === "on"}
    <DecisionsDialog bind:this={decisions} closeMenu={() => (menuOpen = false)} />
  {/if}
  {#if tools.showActivity && devicePreferences.values.showActivity === "on"}
    <ActivityDialog bind:this={activity} closeMenu={() => (menuOpen = false)} />
  {/if}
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
