import { useCallback, useMemo, useRef, useState } from "react";
import { Keyboard, Platform, Text, View, type TextInputInstance } from "react-native";
import type { bots, ui } from "@canopy/contracts";
import type { ModuleId } from "@canopy/domain";
import { projectAwayReason } from "@canopy/client-state/linked-snapshot";
import { ListSkeleton } from "../../ui/Skeleton";
import { Redirect, router } from "expo-router";
import { ScreenFrame, useContentStyleInsets } from "../../ui/ScreenFrame";
import { SidebarFooter } from "./SidebarFooter";
import { SidebarCopyJobs } from "../copy-jobs/SidebarCopyJobs";
import { needsYou } from "@canopy/domain/thread-activity";
import { sidebarWorkingCount } from "@canopy/client-state/sidebar-threads";
import { isThreadSnoozed } from "@canopy/domain/thread-snooze";
import { useLayout } from "../../state/layout";
import { useSession } from "../../state/session";
import { useBotList, useKnownBots } from "../../state/bot-list";
import { useAppearance } from "../../state/appearance";
import { useOverview } from "../../state/overview";
import { useVisibleOverviewThreads } from "../../state/overview-threads";
import { SidebarBotChats } from "./SidebarBotChats";
import { NewChat } from "../bot-rooms/NewChat";
import { Button, IconButton, Segmented } from "../../ui/components";
import { useSidebarListHeader, type SidebarListHeader } from "./SidebarListHeader";
import { styles, useColors } from "../../ui/theme";
import { SearchField } from "../../ui/SearchField";
import { SettingsThreadList } from "./SettingsThreadList";
import { useSidebarThreads } from "./useSidebarThreads";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { SidebarFilterButton, SidebarProjectFilter, SidebarSort } from "./SidebarThreadPickers";
import { useOpenSettingsSection } from "../settings/navigation";
import { AddProjectSheet } from "../settings/AddProject";
import { useDevicePreferences } from "../settings/device-preferences";
import { DiscoveryLinks } from "../explore/DiscoveryLinks";

function useSidebarState() {
  const { session, ready } = useSession();
  const { projects, projectChoices: choices, workers, computers, loaded, stream } = useOverview();
  const { selectedModule: section, selectModule: setSection } = useLayout();
  const { modules, sidebar, updateSidebar } = useAppearance();
  const [queries, setQueries] = useState({ threads: "", bots: "" });
  const sortAnchor = usePickerAnchor();
  const filterAnchor = usePickerAnchor();
  const [threadPicker, setThreadPicker] = useState<"sort" | "filter" | null>(null);
  const selectedProjectId = sidebar.projectIds[0];

  const projectId = choices.find((p) => p.projectIds.includes(selectedProjectId ?? ""))?.id ?? selectedProjectId ?? "";

  const setProjectId = useCallback(
    (nextId: string) => updateSidebar({ projectIds: nextId ? [nextId] : [] }),
    [updateSidebar],
  );

  const projectAway = useCallback(
    (project: ui.Project) => projectAwayReason(project, workers, computers),
    [workers, computers],
  );

  // Bots load in both sections: the Bots tab shows their unread count while you read threads.
  const botList = useBotList();
  const botError = botList.error ? "Could not load bots." : "";
  const botsLoaded = botList.loaded;
  const botActivityLive = stream.connection === "live" && botsLoaded && !botList.stale && !botList.error;
  const query = queries[section].trim().toLowerCase();
  const botSummaries = botList.data?.bots;
  const bots = useKnownBots(botSummaries);

  return {
    session,
    modules,
    ready,
    projects,
    choices,
    projectAway,
    workers,
    loaded,
    stream,
    section,
    setSection,
    queries,
    setQueries,
    bots,
    botSummaries,
    botError,
    botsLoaded,
    botActivityLive,
    sortAnchor,
    filterAnchor,
    threadPicker,
    setThreadPicker,
    projectId,
    setProjectId,
    query,
  };
}

/** Owns thread-activity badge subscriptions so unrelated thread updates never re-render the Bots list. */
function SidebarModuleTabs({
  modules,
  section,
  bots,
  botSummaries,
  live,
  onSelect,
}: {
  modules: readonly ModuleId[];
  section: ModuleId;
  bots: readonly bots.Bot[];
  botSummaries: readonly bots.Bot[] | undefined;
  live: boolean;
  onSelect: (next: ModuleId) => void;
}) {
  const c = useColors("sidebar-header");
  const threads = useVisibleOverviewThreads();
  const { includeAutoresearch } = useDevicePreferences().view;
  const unread = useMemo(() => bots.reduce((sum, bot) => sum + (bot.archived ? 0 : bot.unreadCount), 0), [bots]);

  const activity = useMemo(() => {
    const byId = new Map(threads.map((thread) => [thread.id, thread]));
    const lookup = (id: string) => byId.get(id);
    const liveBots = (botSummaries ?? []).filter((bot) => !bot.archived);

    return {
      working: {
        threads: sidebarWorkingCount(threads, lookup, includeAutoresearch),
        bots: live ? liveBots.filter((bot) => bot.executing).length : 0,
      },
      attention: {
        threads: threads.some((thread) => !thread.deletedAt && needsYou(thread) && !isThreadSnoozed(thread, lookup)),
        bots: liveBots.some((bot) => {
          const request = bot.pendingApproval;

          if (!request) return false;
          const thread = lookup(request.threadId);

          return !thread || !isThreadSnoozed(thread, lookup);
        }),
      },
    };
  }, [threads, botSummaries, live, includeAutoresearch]);

  return (
    <Segmented
      options={modules.map((value) => ({
        value,
        label: value === "threads" ? "Threads" : "Bots",
        badge: value === "bots" ? unread : 0,
        working: activity.working[value],
        attention: activity.attention[value],
      }))}
      value={section}
      onChange={onSelect}
      inactiveColor={c.muted}
      style={{ marginHorizontal: 12, marginBottom: 8 }}
    />
  );
}

function SidebarControls({
  state,
  beforeSwitch,
  focusSearch,
}: {
  state: ReturnType<typeof useSidebarState>;
  beforeSwitch: (searchFocused: boolean) => void;
  focusSearch: boolean;
}) {
  const c = useColors("sidebar-header");
  const { wide } = useLayout();
  const search = useRef<TextInputInstance>(null);
  const [addingProject, setAddingProject] = useState(false);

  const {
    section,
    setSection,
    queries,
    setQueries,
    setThreadPicker,
    projectId,
    choices,
    bots,
    botSummaries,
    stream,
    sortAnchor,
    filterAnchor,
  } = state;

  const filtered = section === "threads" ? choices.find((p) => p.id === projectId) : undefined;

  const searchLabel = filtered
    ? `Search ${filtered.name} threads`
    : section === "bots"
      ? "Search chats"
      : "Search threads";

  const actionSize = wide ? "sm" : "md";

  return (
    <>
      {state.modules.length > 1 && (
        <SidebarModuleTabs
          modules={state.modules}
          section={section}
          bots={bots}
          botSummaries={botSummaries}
          live={stream.connection === "live"}
          onSelect={(next) => {
            if (next === section) return;
            // Android keeps input focus after Back dismisses the keyboard.
            beforeSwitch(!!search.current?.isFocused() && (Platform.OS !== "android" || Keyboard.isVisible()));
            setSection(next);
          }}
        />
      )}
      {addingProject && <AddProjectSheet visible onClose={() => setAddingProject(false)} />}
      <View style={[styles.row, { gap: 0, paddingHorizontal: 8 }]}>
        <SearchField
          bare
          compact={wide}
          ref={search}
          autoFocus={focusSearch}
          label={searchLabel}
          mutedColor={c.muted}
          placeholder={section === "bots" ? "Search chats" : "Search threads"}
          value={queries[section]}
          onChange={(value) => setQueries({ ...queries, [section]: value })}
          style={{ flex: 1 }}
        />
        {section === "bots" ? (
          <View style={{ maxWidth: "55%" }}>
            <NewChat />
          </View>
        ) : (
          <>
            <IconButton
              ref={sortAnchor}
              icon="sort-descending"
              label="Sort threads"
              size={actionSize}
              onPress={() => setThreadPicker("sort")}
            />
            <SidebarFilterButton
              anchor={filterAnchor}
              project={projectId ? (filtered?.name ?? "") : undefined}
              size={actionSize}
              onPress={() => setThreadPicker("filter")}
            />
            <IconButton
              icon="folder-plus"
              label="Add project"
              size={actionSize}
              onPress={() => setAddingProject(true)}
            />
            <IconButton
              icon="pencil-square"
              label="New thread"
              size={actionSize}
              onPress={() => router.push("/new-thread")}
            />
          </>
        )}
      </View>
      <DiscoveryLinks query={queries[section].trim()} projectId={filtered?.id} />
    </>
  );
}

/** Mounted only while the Threads section is active so thread updates never run while viewing Bots. */
function SidebarThreadsPane({
  state,
  header,
}: {
  state: ReturnType<typeof useSidebarState>;
  header: SidebarListHeader;
}) {
  const openSettingsSection = useOpenSettingsSection();
  const c = useColors("sidebar-list");
  const { projects, workers, loaded, query, projectId, setProjectId, stream, queries } = state;
  const navigation = useSidebarThreads(queries.threads);
  const disconnected = ["offline", "unavailable", "error"].includes(stream.connection);

  const empty = useMemo(
    () =>
      !loaded && !disconnected ? (
        <ListSkeleton lines={3} />
      ) : (
        <View style={{ alignItems: "flex-start", gap: 8, paddingHorizontal: 12, paddingVertical: 8 }}>
          <Text style={[styles.meta, { color: c.muted }]}>
            {projectId
              ? "No threads in the selected projects."
              : query
                ? `No thread matches “${query}”.`
                : disconnected
                  ? "Threads appear when the gateway connects."
                  : "No threads yet. Select New thread above to start one."}
          </Text>
          {projectId ? (
            <Button size="sm" variant="ghost" title="Clear filters" onPress={() => setProjectId("")} />
          ) : null}
          {!projectId && !query && workers.some((worker) => !worker.nodeId && worker.online && worker.cliImport) && (
            <Button
              size="sm"
              title="Import CLI threads"
              onPress={() =>
                openSettingsSection("import", {
                  worker: workers.find((worker) => !worker.nodeId && worker.online && worker.cliImport)?.id ?? "",
                })
              }
            />
          )}
        </View>
      ),
    [loaded, c.muted, projectId, query, disconnected, setProjectId, workers, openSettingsSection],
  );

  return (
    <SettingsThreadList
      header={header}
      navigation={navigation}
      loaded={loaded}
      projects={projects}
      workers={workers}
      empty={empty}
    />
  );
}

function SidebarLists({ state, header }: { state: ReturnType<typeof useSidebarState>; header: SidebarListHeader }) {
  // Both lists include the sticky header, so transition only individual rows as they arrive.
  if (state.section === "bots")
    return (
      <SidebarBotChats
        header={header}
        query={state.query}
        bots={state.bots}
        botError={state.botError}
        botsLoaded={state.botsLoaded}
        botActivityLive={state.botActivityLive}
      />
    );

  return <SidebarThreadsPane state={state} header={header} />;
}

function SidebarContent({ state }: { state: ReturnType<typeof useSidebarState> }) {
  const insets = useContentStyleInsets();

  const header = useSidebarListHeader(state.queries.threads, (beforeSwitch, focusSearch) => (
    <SidebarControls state={state} beforeSwitch={beforeSwitch} focusSearch={focusSearch} />
  ));

  return (
    <>
      {header.backdrop}
      <View
        style={{
          flex: 1,
          marginTop: insets.top,
          paddingLeft: insets.left,
          paddingRight: insets.right,
          overflow: "hidden",
        }}
      >
        {/* Only the list is clipped here. The brand behind it can travel through the status bar. */}
        <View style={{ flex: 1, marginTop: -header.brandHeight }}>
          <SidebarLists state={state} header={header} />
        </View>
      </View>
    </>
  );
}

/** The thread and bot list: a full screen on phones, the persistent sidebar on wide windows. */
export function AppSidebar() {
  const c = useColors();
  const state = useSidebarState();

  const {
    ready,
    session,
    workers,
    stream,
    sortAnchor,
    filterAnchor,
    threadPicker,
    setThreadPicker,
    choices,
    projectAway,
    setProjectId,
    projectId,
  } = state;

  const [pickersOpened, setPickersOpened] = useState({ sort: false, filter: false });

  if (threadPicker && !pickersOpened[threadPicker]) setPickersOpened({ ...pickersOpened, [threadPicker]: true });

  if (!ready) return <ListSkeleton />;

  if (!session) return <Redirect href="/pair" />;

  return (
    <ScreenFrame
      backgroundColor={c.sidebar}
      footer={
        <>
          {state.modules.includes("threads") && <SidebarCopyJobs />}
          <SidebarFooter workers={workers} stream={stream} />
        </>
      }
    >
      <SidebarContent state={state} />
      {state.section === "threads" && (
        <>
          {pickersOpened.sort && (
            <SidebarSort anchor={sortAnchor} visible={threadPicker === "sort"} onClose={() => setThreadPicker(null)} />
          )}
          {pickersOpened.filter && (
            <SidebarProjectFilter
              anchor={filterAnchor}
              choices={choices}
              projectAway={projectAway}
              setProjectId={setProjectId}
              projectId={projectId}
              visible={threadPicker === "filter"}
              onClose={() => setThreadPicker(null)}
            />
          )}
        </>
      )}
    </ScreenFrame>
  );
}
