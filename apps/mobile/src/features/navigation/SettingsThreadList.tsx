import { memo, useCallback, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { FlatList, Text } from "react-native";
import { ui } from "@canopy/contracts";
import { visibleSidebarEntries } from "@canopy/domain/sidebar-groups";
import { useDevicePreferences } from "../settings/device-preferences";
import { useSession } from "../../state/session";
import { SidebarGroupHeading, SidebarNesting } from "./SidebarGroupHeading";
import { sidebarEntries } from "@canopy/domain/sidebar-entries";
import { styles, useColors, weightedFont } from "../../ui/theme";
import type { SidebarListHeader } from "./SidebarListHeader";
import Animated, { LayoutAnimationConfig } from "react-native-reanimated";
import { useArrivals } from "../../ui/MotionViews";
import { useMotion } from "../../ui/motion";
import { useContentInsets } from "../../ui/ScreenFrame";
import { SidebarThreadTreeRow } from "./SidebarThreadTree";
import type { useSidebarThreads } from "./useSidebarThreads";
import {
  archivedEntries,
  SidebarArchivedHeader,
  SidebarArchivedRow,
  SidebarArchiveFooter,
  useArchivedThreads,
} from "./SidebarArchivedThreads";
import { useSectionChanges, useSnoozedThreads, useThreadSection } from "./useThreadSection";
import { SidebarThreadDisclosure } from "./SidebarThreadDisclosure";
import { sidebarRowPadding, useSidebarTypography } from "./sidebar-scale";
import { GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import { useSidebarOrder } from "./sidebar-order";
import { SidebarDragContext, useSidebarDrag, type SidebarListEntry } from "./sidebar-drag";
import { dragItems } from "./sidebar-drag-target";
import { SidebarDragFeedback, SidebarOrderCell } from "./SidebarDragFeedback";

const ThreadFlatList = Animated.createAnimatedComponent(FlatList<SidebarListEntry>);
const sidebarEntryKey = (entry: SidebarListEntry) => entry.key;
const EMPTY_DRAG_ITEMS: ReturnType<typeof dragItems> = {};
const EMPTY_SIDES: readonly ui.Thread[] = [];

function useSidebarListData(
  navigation: ReturnType<typeof useSidebarThreads>,
  snoozed: ReturnType<typeof useSnoozedThreads>,
  archive: ReturnType<typeof useArchivedThreads>,
  automaticOpen: boolean,
  disclosing: boolean,
) {
  const { view } = useDevicePreferences();
  const { workingThreadsExpanded: workingOpen, groupByWorktree, automaticSection } = view;
  const { filtered, settings, choices } = navigation;
  const custom = navigation.sortMode === "custom";
  const searching = Boolean(navigation.query.trim());
  const { botDirectory } = useSession();

  const botNames = useSyncExternalStore(botDirectory.subscribe, () =>
    automaticOpen ? botDirectory.names() : undefined,
  );

  const grouping = useMemo(
    () => ({
      groupByWorktree,
      automaticSection,
      automaticOpen,
      ...(botNames && { botNames }),
    }),
    [groupByWorktree, automaticSection, automaticOpen, botNames],
  );

  const entries = useMemo(
    () => sidebarEntries(filtered, settings, choices, workingOpen, grouping),
    [filtered, settings, choices, workingOpen, grouping],
  );

  const natural = useMemo(
    () =>
      !custom || filtered.pins.size === 0
        ? entries
        : sidebarEntries({ ...filtered, pins: new Set() }, settings, choices, workingOpen, grouping),
    [custom, entries, filtered, settings, choices, workingOpen, grouping],
  );

  const visible = useMemo(
    () => visibleSidebarEntries(entries, view.collapsedSidebarGroups, searching),
    [entries, view.collapsedSidebarGroups, searching],
  );

  const dragList = useMemo(
    () => (custom ? dragItems(visible, natural, settings.pinnedThreadIds) : EMPTY_DRAG_ITEMS),
    [visible, natural, settings.pinnedThreadIds, custom],
  );

  const { expanded, visible: archiveVisible, roots } = archive;

  const archiveRows = useMemo(
    () => archivedEntries({ expanded, visible: archiveVisible, roots }),
    [expanded, archiveVisible, roots],
  );

  const data = useMemo<SidebarListEntry[]>(() => {
    const active: SidebarListEntry[] = [];
    const working: SidebarListEntry[] = [];
    const automatic: SidebarListEntry[] = [];
    const sections = { active, working, automatic };
    let section: keyof typeof sections = "active";

    for (const entry of visible) {
      const sectionHeading = entry.heading && !entry.groupKind;

      if (sectionHeading) section = entry.working ? "working" : entry.automatic ? "automatic" : "active";
      sections[section].push({ ...entry, section: sectionHeading ? "active" : section });
    }

    const workingFirst = view.workingSectionPosition === "top";

    const rows: SidebarListEntry[] = [
      ...(workingFirst ? working : active),
      ...(workingFirst ? active : working),
      ...automatic,
      ...(!visible.length && !snoozed.count ? [{ key: "empty", section: "empty" as const }] : []),
      ...snoozed.entries,
      ...archiveRows,
    ];

    // Insert or remove the section in one layout without gliding other cells over the new rows.
    return disclosing ? rows.map((row) => ({ ...row, disclosing: true })) : rows;
  }, [visible, view.workingSectionPosition, snoozed.count, snoozed.entries, archiveRows, disclosing]);

  const rootIds = useMemo(() => new Set(filtered.roots.map((t) => t.id)), [filtered.roots]);
  const dataKeys = useMemo(() => data.map(sidebarEntryKey), [data]);

  return { entries, natural, dragList, data, rootIds, dataKeys };
}

export function SettingsThreadList({
  header,
  navigation,
  projects,
  workers,
  loaded,
  empty,
}: {
  header: SidebarListHeader;
  navigation: ReturnType<typeof useSidebarThreads>;
  loaded: boolean;
  projects: ui.Project[];
  workers: ui.Worker[];
  empty: ReactNode;
}) {
  const { rise } = useMotion();
  const insets = useContentInsets();
  const { view, setView } = useDevicePreferences();
  const { workingThreadsExpanded: workingOpen } = view;
  const automatic = useThreadSection(navigation.query, "automaticThreadsExpanded");
  const automaticOpen = view.automaticSection && automatic.expanded;
  const snoozed = useSnoozedThreads(navigation);
  const archive = useArchivedThreads(navigation);
  const changed = useSectionChanges(workingOpen, automaticOpen, snoozed.expanded);

  const { entries, natural, dragList, data, rootIds, dataKeys } = useSidebarListData(
    navigation,
    snoozed,
    archive,
    automaticOpen,
    changed.working || changed.automatic || changed.snoozed,
  );

  const { settings } = navigation;
  const order = useSidebarOrder(entries, natural, settings);
  const custom = navigation.sortMode === "custom";

  const { context, gesture, frame, list, content } = useSidebarDrag(
    dragList,
    settings.groupByProject,
    custom,
    order,
    header.offset,
    header.listTop,
  );

  const arrival = useArrivals(dataKeys, loaded);
  const toggleWorking = useCallback(() => setView({ workingThreadsExpanded: !workingOpen }), [setView, workingOpen]);

  const contentContainerStyle = useMemo(
    () => ({ ...header.listProps.contentContainerStyle, paddingBottom: 8 }),
    [header.listProps.contentContainerStyle],
  );

  const listFooter = useMemo(() => <SidebarArchiveFooter archive={archive} header={header} />, [archive, header]);
  const onContentSizeChange = useCallback((_: number, height: number) => content.set(height), [content]);

  const renderItem = useCallback(
    ({ item }: { item: SidebarListEntry }) => {
      const { section } = item;
      const disclosureRow = section === "working" || section === "automatic" || section === "snoozed";
      const toggled = disclosureRow && changed[section];

      return (
        <Animated.View
          entering={toggled ? undefined : arrival(item.key)}
          exiting={disclosureRow ? undefined : rise.exiting}
          style={disclosureRow && { paddingTop: 2 }}
        >
          <SidebarNesting depth={item.depth}>
            <SidebarListEntryView
              {...{ item, navigation, archive, snoozed, automatic, rootIds, projects, workers, empty, workingOpen }}
              onWorking={toggleWorking}
            />
          </SidebarNesting>
        </Animated.View>
      );
    },
    [
      changed,
      automatic,
      arrival,
      rise.exiting,
      navigation,
      archive,
      snoozed,
      rootIds,
      projects,
      workers,
      empty,
      workingOpen,
      toggleWorking,
    ],
  );

  return (
    <SidebarDragContext.Provider value={context}>
      {/* Switching to Bots unmounts the whole list: its rows leave at once instead of fading over the next list. */}
      <LayoutAnimationConfig skipExiting>
        <GestureHandlerRootView style={[styles.fill, { marginBottom: insets.bottom }]}>
          <GestureDetector gesture={gesture}>
            <Animated.View ref={frame} style={styles.fill}>
              <ThreadFlatList
                ref={list}
                data={data}
                CellRendererComponent={SidebarOrderCell}
                keyExtractor={sidebarEntryKey}
                {...header.listProps}
                contentContainerStyle={contentContainerStyle}
                initialNumToRender={12}
                maxToRenderPerBatch={8}
                windowSize={7}
                onEndReached={archive.more}
                onEndReachedThreshold={0.4}
                ListFooterComponentStyle={!archive.expanded && { flexGrow: 1 }}
                ListFooterComponent={listFooter}
                onContentSizeChange={onContentSizeChange}
                renderItem={renderItem}
              />
              <SidebarDragFeedback entries={entries} />
            </Animated.View>
          </GestureDetector>
        </GestureHandlerRootView>
      </LayoutAnimationConfig>
    </SidebarDragContext.Provider>
  );
}

const SidebarListEntryView = memo(function SidebarListEntryView({
  item,
  navigation,
  archive,
  snoozed,
  automatic,
  rootIds,
  projects,
  workers,
  empty,
  workingOpen,
  onWorking,
}: {
  item: SidebarListEntry;
  navigation: ReturnType<typeof useSidebarThreads>;
  archive: ReturnType<typeof useArchivedThreads>;
  snoozed: ReturnType<typeof useSnoozedThreads>;
  automatic: ReturnType<typeof useThreadSection>;
  rootIds: ReadonlySet<string>;
  projects: ui.Project[];
  workers: ui.Worker[];
  empty: ReactNode;
  workingOpen: boolean;
  onWorking: () => void;
}) {
  const c = useColors("sidebar-list");
  const type = useSidebarTypography();
  const { current, activeThreadId, filtered } = navigation;

  if (item.section === "empty") return empty;

  if (item.section === "archived-heading") return <SidebarArchivedHeader archive={archive} />;

  if (item.section === "archived" && item.thread) return <SidebarArchivedRow thread={item.thread} archive={archive} />;

  if (item.section === "snoozed-heading")
    return (
      <SidebarThreadDisclosure
        label={`Snoozed (${snoozed.count})`}
        expanded={snoozed.expanded}
        onToggle={snoozed.toggle}
      />
    );

  if (item.working && item.heading)
    return <SidebarThreadDisclosure working label={item.heading} expanded={workingOpen} onToggle={onWorking} />;

  if (item.automatic && item.heading)
    return <SidebarThreadDisclosure label={item.heading} expanded={automatic.expanded} onToggle={automatic.toggle} />;

  if (item.thread) {
    const sleeping = item.section === "snoozed";
    const children = sleeping ? filtered.snoozedSides : filtered.sides;

    return (
      <SidebarThreadTreeRow
        thread={item.thread}
        snoozed={sleeping}
        groupedProject={item.groupedProject}
        groupedWorktree={item.depth === 2}
        sideThreads={children.get(item.thread.id) ?? EMPTY_SIDES}
        rootIds={sleeping ? undefined : rootIds}
        showSides={(sleeping || item.section === "automatic") && automatic.searching}
        current={current}
        activeThreadId={activeThreadId}
        projects={projects}
        workers={workers}
        reorder={!sleeping && navigation.sortMode === "custom" && !item.thread.nodeId}
      />
    );
  }

  if (item.groupKind)
    return (
      <SidebarGroupHeading
        entry={item}
        project={projects.find((project) => project.id === item.projectId)}
        searching={Boolean(navigation.query.trim())}
      />
    );

  return (
    <Text
      accessibilityRole="header"
      numberOfLines={1}
      style={[
        type.heading,
        weightedFont(type.heading.fontFamily, "medium"),
        { color: c.muted, paddingHorizontal: sidebarRowPadding, paddingTop: 12, paddingBottom: 4 },
      ]}
    >
      {item.heading}
    </Text>
  );
});
