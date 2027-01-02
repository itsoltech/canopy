import { useState, useSyncExternalStore, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Pressable } from "react-native-gesture-handler";
import type { Workspace, WorkspaceEntry } from "@canopy/domain/workspace";
import { tabName, tabPath, tabDirty } from "@canopy/domain/workspace-modules";
import { Badge } from "../../ui/Badge";
import { Icon } from "../../ui/Icon";
import { MinimumTouchTarget } from "../../ui/density";
import { PickerAnchorContext, usePickerAnchor, type PickerAnchor } from "../../ui/PickerPopover";
import { Skeleton } from "../../ui/Skeleton";
import { font, useColors, useTypography } from "../../ui/theme";
import { WorkspaceTabActions } from "./WorkspaceTabActions";
import { WorkspaceTabPicker } from "./WorkspaceTabPicker";

type TabMark = { icon: ReactNode; label?: string };

export function WorkspaceTabs({
  view,
  title,
  createdViaMcp = false,
  loading = false,
  expanded = false,
  mark,
}: {
  view: Workspace;
  title: string;
  createdViaMcp?: boolean;
  loading?: boolean;
  expanded?: boolean;
  mark: TabMark;
}) {
  useSyncExternalStore(view.store.subscribe, view.store.getVersion);
  const anchor = usePickerAnchor();
  const [open, setOpen] = useState(false);
  const [actions, setActions] = useState<WorkspaceEntry>();
  const [observedError, setObservedError] = useState(view.error);
  const current = view.current;
  const name = current ? tabName(current) : title;
  const count = view.tabs.length + 1;
  const dirty = Boolean(current && tabDirty(current));
  const showThreadTab = expanded && Boolean(current);

  if (view.error !== observedError) {
    setObservedError(view.error);

    if (view.error) setOpen(true);
  }

  return (
    <MinimumTouchTarget.Provider value={48}>
      <View style={s.tabs}>
        {showThreadTab && (
          <TabButton
            name={title}
            label={title}
            createdViaMcp={createdViaMcp}
            active={false}
            mark={mark}
            onPress={() => view.select("thread")}
          />
        )}
        <TabButton
          ref={anchor}
          name={name}
          createdViaMcp={!current && createdViaMcp}
          label={`Switch tab, ${name}${current ? `, ${tabPath(current)}` : ""}, ${count} ${count === 1 ? "tab" : "tabs"}${dirty ? ", Unsaved changes" : ""}${current?.preview ? ", Preview" : ""}`}
          active
          switcher
          mark={showThreadTab ? undefined : mark}
          expanded={open || !!actions}
          dirty={dirty}
          preview={current?.preview}
          loading={loading}
          onPress={() => setOpen(true)}
          onLongPress={current ? () => setActions(current) : undefined}
        />
      </View>
      <PickerAnchorContext value={anchor}>
        <WorkspaceTabPicker
          view={view}
          title={title}
          createdViaMcp={createdViaMcp}
          visible={open}
          onClose={() => setOpen(false)}
          onTabActions={setActions}
        />
        <WorkspaceTabActions view={view} tab={actions} onClose={() => setActions(undefined)} />
      </PickerAnchorContext>
    </MinimumTouchTarget.Provider>
  );
}

function TabButton({
  ref,
  name,
  label,
  createdViaMcp,
  active,
  switcher = false,
  expanded,
  dirty = false,
  preview = false,
  loading = false,
  mark,
  onPress,
  onLongPress,
}: {
  ref?: PickerAnchor;
  name: string;
  label: string;
  createdViaMcp: boolean;
  active: boolean;
  switcher?: boolean;
  expanded?: boolean;
  dirty?: boolean;
  preview?: boolean;
  loading?: boolean;
  mark?: TabMark;
  onPress: () => void;
  onLongPress?: () => void;
}) {
  const c = useColors();
  const type = useTypography();
  const [hovered, setHovered] = useState(false);

  return (
    <Pressable
      ref={ref}
      accessibilityRole={switcher ? "button" : "tab"}
      accessibilityLabel={[label, createdViaMcp && "Created via MCP", mark?.label].filter(Boolean).join(", ")}
      accessibilityState={{ expanded: switcher ? expanded : undefined, selected: active, disabled: loading }}
      disabled={loading}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [
        s.tab,
        Boolean(mark) && s.leadingTab,
        switcher && s.trailingTab,
        { backgroundColor: !loading && (pressed || hovered) ? c.pressed : "transparent" },
      ]}
    >
      {mark && (
        <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {mark.icon}
        </View>
      )}
      {loading ? (
        <View style={s.name}>
          <Skeleton style={{ width: 80, height: 16 }} />
        </View>
      ) : (
        <Text
          numberOfLines={1}
          style={[
            type.chrome,
            s.name,
            { color: active ? c.text : c.muted },
            preview &&
              (type.chrome.fontFamily === font.regular ? { fontFamily: font.regularItalic } : { fontStyle: "italic" }),
          ]}
        >
          {name}
        </Text>
      )}
      {createdViaMcp && <Badge>MCP</Badge>}
      {switcher && (
        <>
          <View style={[s.dot, { backgroundColor: dirty ? c.text : "transparent" }]} />
          <Icon name="chevron-down" color={c.icon} />
        </>
      )}
    </Pressable>
  );
}

const s = StyleSheet.create({
  tabs: { flexShrink: 1, minWidth: 0, flexDirection: "row", alignSelf: "stretch" },
  tab: {
    flexShrink: 1,
    minWidth: 0,
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 4,
  },
  leadingTab: { paddingStart: 10 },
  trailingTab: { paddingEnd: 14 },
  name: { flexShrink: 1, minWidth: 0 },
  dot: { width: 5, height: 5, borderRadius: 3 },
});
