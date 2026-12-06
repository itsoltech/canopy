<script lang="ts">
  import "./sidebar-rows.css";
  import { page } from "$app/state";
  import { remoteDrafts } from "#lib/features/drafts/remote.svelte.ts";
  import { webDrafts } from "#lib/features/drafts/local.svelte.ts";
  import LiveBotsNav from "#lib/features/bots/components/LiveBotsNav.svelte";
  import { botList } from "#lib/features/bots/bot-list.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { isSettingsRoute } from "#lib/features/settings/settings-route.ts";
  import { needsYou, workingTreeCount } from "#lib/features/threads/activity.ts";
  import { newThreadComposerFocus } from "#lib/features/threads/new-thread-composer-focus.ts";
  import { isThreadSnoozed } from "@canopy/domain/thread-snooze";
  import { CANOPY_VERSION, releaseChannel } from "@canopy/domain/release/version";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import StatusDot from "#lib/shared/ui/StatusDot.svelte";
  import { pendingHabitCount } from "#lib/features/memory/habit-suggestions.svelte.ts";
  import { habitSuggestionCount } from "#lib/features/memory/habits-format.ts";
  import ConnectionStatus from "./ConnectionStatus.svelte";
  import UpdatesIndicator from "#lib/features/desktop/UpdatesIndicator.svelte";
  import SidebarUsage from "#lib/features/providers/SidebarUsage.svelte";
  import SidebarHeader from "./SidebarHeader.svelte";
  import SidebarBackdrop from "./SidebarBackdrop.svelte";
  import PluginPoint from "#lib/features/plugins/host/PluginPoint.svelte";
  import PluginLayers from "#lib/features/plugins/host/PluginLayers.svelte";
  import SectionSwitch from "./SectionSwitch.svelte";
  import type { ModuleId } from "@canopy/domain";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import { sectionMemory, sectionOf } from "./sections.svelte.ts";
  import SidebarThreads from "./SidebarThreads.svelte";
  import SidebarFilters from "./SidebarFilters.svelte";
  import SidebarSort from "./SidebarSort.svelte";
  import SidebarCopyJobs from "#lib/features/projects/SidebarCopyJobs.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import { keybindings } from "#lib/features/commands/keybindings.svelte.ts";
  import { useAddProject } from "#lib/features/projects/add/add-project.svelte.ts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import UsageReportSummary from "#lib/features/usage/UsageReportSummary.svelte";
  import WorkersSummary from "#lib/features/workers/WorkersSummary.svelte";
  import SidebarFooterPopover from "./SidebarFooterPopover.svelte";
  import { footerPopovers } from "./footer-popovers.svelte.ts";

  const channel = releaseChannel(CANOPY_VERSION);
  const footer = footerPopovers();
  const capabilities = useGatewayCapabilities();
  const addProject = useAddProject();

  /**
   * App sidebar: logo, the Threads | Bots switch (follows the route;
   * Settings keeps the last section), search over the current section, its list, and the footer.
   */
  let {
    currentThreadId,
    currentProjectId,
    onOpenUsage,
    onOpenActivity,
  }: {
    currentThreadId?: string | undefined;
    currentProjectId?: string | undefined;
    onOpenUsage: () => void;
    onOpenActivity: () => void;
  } = $props();

  const overview = useOverview();

  const newThreadHref = $derived(
    currentProjectId && overview.projectChoice(currentProjectId)
      ? `/threads/new?project=${encodeURIComponent(currentProjectId)}`
      : "/threads/new",
  );

  const settings = useSettings();
  const requested = $derived(sectionOf(page.url.pathname) ?? sectionMemory.current);
  const section = $derived(requested && settings.moduleEnabled(requested) ? requested : settings.enabledModules[0]);
  const searchLabel = $derived(section === "threads" ? "Search threads" : "Search chats");
  const queries = $state<Record<ModuleId, string>>({ threads: "", bots: "" });

  $effect(() => {
    if (!settings.loaded || section !== "threads" || !webDrafts.ready) return;
    void remoteDrafts.load().catch(() => {});

    return remoteDrafts.subscribe();
  });

  $effect(() => {
    const query = queries.threads;
    const timer = setTimeout(() => (overview.warmQuery = query), 500);

    return () => clearTimeout(timer);
  });

  const threadsAttention = $derived(
    [...overview.threads.values()].some(
      (thread) => needsYou(thread) && !isThreadSnoozed(thread, (id) => overview.threads.get(id)),
    ),
  );

  // Turns running right now, one per thread tree; snoozed trees stay quiet here as in the list.
  const threadsWorking = $derived(
    workingTreeCount(
      overview.threads.values(),
      (id) => overview.threads.get(id),
      (thread) => isThreadSnoozed(thread, (id) => overview.threads.get(id)),
    ),
  );

  // Bots: unread messages as a number on the Bots segment; a card waiting for you without unread ones as a dot.
  $effect(() => (settings.loaded && settings.moduleEnabled("bots") ? botList.use() : undefined));

  const liveBots = $derived(botList.list.filter((bot) => !bot.archived));
  const botsUnread = $derived(liveBots.reduce((sum, bot) => sum + bot.unreadCount, 0));
  const botsWorking = $derived(liveBots.filter((bot) => botList.executing(bot.id)).length);

  const botsAttention = $derived(
    liveBots.some((bot) => bot.pendingApproval && !overview.threadSnoozed(bot.pendingApproval.threadId)),
  );

  const workerCount = $derived(overview.workers.length);
  const online = $derived(overview.workers.filter((w) => w.online).length);
  const allowWorkers = $derived(capabilities?.archiveWorkerFilter === true);
  const workerIds = $derived(allowWorkers ? devicePreferences.view.workerIds : []);

  // Settings as a page (loaded on its own) or over the current one.
  const settingsActive = $derived(isSettingsRoute(page.route.id) || isSettingsRoute(page.shallow?.route?.id));
  const habitCount = $derived(pendingHabitCount(overview, capabilities));
  const settingsLabel = $derived(habitCount ? `Open settings, ${habitSuggestionCount(habitCount)}` : "Open settings");

  const manageWorkers = $derived(capabilities?.supports("/settings/workers") ?? true);

  const workerShortcut =
    "relative flex shrink-0 items-center rounded-lg text-sm/5 text-zinc-500 sm:text-xs/5 dark:text-zinc-400";

  const iconLink =
    "relative grid size-9 place-items-center rounded-lg text-icon-muted hover:bg-zinc-950/5 hover:text-icon-emphasis focus-ring sm:size-8 dark:hover:bg-white/5 desktop:cursor-default";

  function focusNewThread(event: MouseEvent & { currentTarget: HTMLAnchorElement }) {
    if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;

    const drawer = event.currentTarget.closest("dialog");
    newThreadComposerFocus.activate(event, window, (focus) => {
      // The narrow sidebar's native dialog returns focus to its opener as navigation closes it.
      return (
        focus.target === document.body ||
        (focus instanceof FocusEvent &&
          !!drawer &&
          !drawer.open &&
          focus.relatedTarget instanceof Node &&
          drawer.contains(focus.relatedTarget))
      );
    });
  }
</script>

<!-- Compact chrome (docs/ui-scale.md): text one step below the pages beside it. -->
<div class="density-chrome sidebar-scale @container relative flex h-full flex-col">
  <PluginLayers target="navigation.sidebar" position="belowContent" />
  <div class="relative isolate shrink-0">
    <SidebarBackdrop {channel} />
    <SidebarHeader {channel} />

    {#if settings.loaded}
      {#if settings.enabledModules.length > 1 && (capabilities?.supports("/bots") ?? true)}<SectionSwitch
          sections={settings.enabledModules}
          active={section}
          needsAttention={{ threads: threadsAttention, bots: botsAttention }}
          counts={{ bots: botsUnread }}
          working={{ threads: threadsWorking, bots: botsWorking }}
          class="sidebar-foreground sidebar-gutter pb-2"
        />{/if}

      <div class="sidebar-foreground sidebar-inset flex items-center pb-2">
        <label
          class={[
            "flex min-w-0 flex-1 items-center gap-1 rounded-lg py-2 ps-(--sidebar-row-padding) text-zinc-500 has-focus-visible:outline-2 has-focus-visible:outline-brand-500 sm:py-1.5 dark:text-zinc-400",
            section === "bots" && "@min-[16rem]:pe-(--sidebar-row-padding)",
          ]}
        >
          <Icon name="magnifying-glass" class="fill-zinc-400 dark:fill-zinc-500" />
          <span class="sr-only">{searchLabel}</span>
          <input
            type="search"
            name="q"
            bind:value={queries[section]}
            placeholder={searchLabel}
            autocomplete="off"
            class="min-w-0 flex-1 bg-transparent text-base/6 text-ellipsis text-zinc-950 placeholder:text-zinc-500 focus:outline-none sm:text-sm/6 dark:text-white dark:placeholder:text-zinc-400 [&::-webkit-search-cancel-button]:hidden"
          />
          {#if queries[section]}
            <span class="flex size-6 shrink-0 items-center justify-center">
              <button
                type="button"
                aria-label="Clear search"
                onclick={() => (queries[section] = "")}
                class="-my-1 -mr-1 grid size-6 shrink-0 place-items-center rounded-md text-zinc-400 focus-ring hover:bg-zinc-950/5 hover:text-zinc-700 dark:text-zinc-500 dark:hover:bg-white/5 dark:hover:text-zinc-200"
              >
                <Icon name="x-mark" class="size-3.5" />
              </button>
            </span>
          {/if}
        </label>
        {#if section === "threads"}
          <div class="flex shrink-0 items-center">
            <SidebarSort />
            <SidebarFilters {allowWorkers} {workerIds} />
            {#if addProject}<IconButton
                icon="folder-plus"
                label="Add project"
                tooltipOptions={{ hotkey: keybindings.get("new-project")[0] }}
                onclick={() => addProject.show()}
              />{/if}
            <a
              href={newThreadHref}
              class={iconLink}
              aria-label="New thread"
              data-sveltekit-reset="false"
              onclick={focusNewThread}
              {@attach tooltip("New thread")}
            >
              <Icon name="pencil-square" />
            </a>
          </div>
        {:else if capabilities?.verified && capabilities.independentBotGroups && capabilities.methods?.includes("CreateBotRoom")}
          <DropdownMenu label="New chat" placement="bottom-end">
            {#snippet trigger(props)}
              <Button {...props} variant="ghost" icon="plus" class="h-9 shrink-0 sm:h-8 @max-[16rem]:[&_svg]:hidden"
                >New chat</Button
              >
            {/snippet}
            <MenuItem href="/bots?create=1" icon="chat-bubble-left">Create bot</MenuItem>
            <MenuItem href="/bots?create=room" icon="user-group">Create group</MenuItem>
          </DropdownMenu>
        {:else}
          <ButtonLink href="/bots?create=1" variant="ghost" icon="plus" class="h-9 sm:h-8 @max-[16rem]:[&_svg]:hidden"
            >Create bot</ButtonLink
          >
        {/if}
      </div>
    {/if}
  </div>

  {#if settings.loaded}
    <nav
      class="sidebar-foreground sidebar-list min-h-0 flex-1 scroll-stable overflow-y-auto pb-3"
      aria-label={section === "threads" ? "Threads" : "Bots"}
    >
      <PluginPoint target="navigation.sidebar" model={{ section }}>
        {#if section === "threads"}
          <SidebarThreads {currentThreadId} {workerIds} query={queries.threads} />
        {:else}
          <LiveBotsNav query={queries.bots} />
        {/if}
      </PluginPoint>
    </nav>

    {#if settings.moduleEnabled("threads")}<SidebarCopyJobs />{/if}
  {:else}
    <div class="flex-1"></div>
  {/if}

  <div
    class="sidebar-inset flex shrink-0 flex-wrap items-center gap-x-1 border-t border-zinc-950/5 py-2 dark:border-white/5"
  >
    <div class="flex shrink-0 items-center gap-1 @max-[21.25rem]:gap-0.5">
      <a
        href="/settings"
        class={[iconLink, "shrink-0", settingsActive && "text-icon-emphasis"]}
        aria-label={settingsLabel}
        title={settingsLabel}
      >
        <span class="relative inline-flex">
          <Icon name="cog-6-tooth" />
          {#if habitCount}<span class="absolute -top-0.5 -right-1 flex"><StatusDot tone="amber" /></span>{/if}
        </span>
      </a>
      {#if capabilities?.supports("/usage") ?? true}
        <SidebarFooterPopover panel={footer.usage} label="Usage">
          {#snippet trigger(props)}
            <IconButton
              {...props}
              icon="table-cells"
              label="Open usage report"
              tooltipText={footer.usage.isOpen() ? "" : undefined}
              onclick={() => {
                props.onclick();
                onOpenUsage();
              }}
            />
          {/snippet}
          <UsageReportSummary open={footer.usage.isOpen()} />
        </SidebarFooterPopover>
      {/if}
      {#if capabilities?.supportsMethod("GetOwnerActivity") ?? true}
        <IconButton icon="calendar-days" label="Open activity" onclick={onOpenActivity} />
      {/if}
      <UpdatesIndicator panel={footer.updates} />
      {#if overview.resyncs > 0 && workerCount !== 1}
        <SidebarFooterPopover panel={footer.workers} label="Workers" class="shrink-0">
          {#snippet trigger(props)}
            {#snippet count()}
              <span class="grid size-9 shrink-0 place-items-center sm:size-8">
                <Icon name="server" class="size-3.5" />
              </span>
              <span class="max-w-16 truncate pe-1 tabular-nums @max-[21.25rem]:sr-only">{online}/{workerCount}</span>
            {/snippet}
            {#if manageWorkers}
              <a
                {...props}
                href="/settings/workers"
                aria-label={`Open worker settings, ${online} of ${workerCount} workers online`}
                class={[
                  workerShortcut,
                  "focus-ring hover:bg-zinc-950/5 hover:text-zinc-950 dark:hover:bg-white/5 dark:hover:text-white desktop:cursor-default",
                ]}>{@render count()}</a
              >
            {:else}
              <div
                {...props}
                onclick={undefined}
                role="img"
                aria-label={`${online} of ${workerCount} workers online`}
                class={workerShortcut}
              >
                {@render count()}
              </div>
            {/if}
          {/snippet}
          <WorkersSummary onclose={footer.workers.close} />
        </SidebarFooterPopover>
      {/if}
    </div>
    <div class="ms-auto flex shrink-0 items-center gap-1">
      <SidebarUsage panel={footer.providerUsage} />
      <ConnectionStatus
        hasSnapshot={overview.resyncs > 0}
        recovery={overview.recovery}
        connection={overview.connection}
        quietWhenLive={capabilities?.ownGateway ?? false}
      />
    </div>
  </div>
  <PluginLayers target="navigation.sidebar" position="aboveContent" />
</div>

<style>
  .sidebar-scale:has(> :global([data-plugin-layer-placement])) {
    isolation: isolate;
  }
  .sidebar-list {
    padding-inline: var(--sidebar-row-inset) calc(var(--sidebar-row-inset) / 2);
  }
  .sidebar-list::-webkit-scrollbar {
    width: 6px;
  }
  .sidebar-list::-webkit-scrollbar-thumb {
    border-inline-width: 1px;
  }

  /* Keep muted navigation controls and list captions legible in both themes. */
  .sidebar-scale :global(.sidebar-foreground) {
    --theme-zinc-500: color-mix(in srgb, var(--theme-muted) 80%, var(--theme-ink));
    --sidebar-working-light: var(--theme-sky-800);
  }
  :global(.dark) .sidebar-scale :global(.sidebar-foreground) {
    --theme-zinc-400: var(--theme-zinc-500);
  }
</style>
