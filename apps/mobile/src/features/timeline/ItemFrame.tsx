import { createContext, useContext, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import Animated from "react-native-reanimated";
import { ItemStatus } from "@canopy/contracts";
import type { IconName } from "@canopy/ui/icons";
import { Icon } from "../../ui/Icon";
import { useAnchoredToggle } from "../../ui/feed-anchor";
import { styles, useColors } from "../../ui/theme";
import { useTone } from "../../ui/tone";
import { ItemStatusIcon } from "./ItemStatusIcon";
import { Chevron } from "../../ui/MotionViews";
import { ActivityGroup, activityHeader, compactActivityIconSize } from "./activity-header";
import { ActivitySurface } from "./ActivitySurface";
import { useItemContent } from "./item-content";
import { LazyItemContent } from "./LazyItemContent";

/** The nested items of the item a frame shows (web: item-context.ts); a frame shows them inside its details. */
export const ItemChildren = createContext<ReactNode>(undefined);

/**
 * One-line activity row (tool, command, file change …) that opens to its details (web: ItemFrame). It always starts
 * closed; only the reader opens it. Set in the work context (docs/ui-scale.md): a step under the messages around it.
 * `nested`: the items under it (a subagent's work), shown inside its details behind a rail.
 */
export function ItemFrame({
  icon,
  lead,
  status,
  tone = "neutral",
  title,
  aside,
  children,
  renderBody,
  nested,
  label,
}: {
  icon: IconName;
  lead?: ReactNode;
  status: ItemStatus;
  tone?: "neutral" | "violet" | "rose";
  title: ReactNode;
  aside?: ReactNode;
  children?: ReactNode;
  renderBody?: () => ReactNode;
  nested?: ReactNode;
  /** What a screen reader says for the row. */
  label?: string;
}) {
  const c = useColors();
  const grouped = useContext(ActivityGroup);
  const [open, setOpen] = useState(false);
  const inherited = useContext(ItemChildren);
  const lazy = useItemContent();
  nested ??= inherited;
  const { header, toggle } = useAnchoredToggle();
  const violet = useTone("violet").dot;
  const rose = useTone("rose").dot;

  const iconColor = tone === "violet" ? violet : tone === "rose" || status === ItemStatus.FAILED ? rose : c.icon;
  const body = Boolean(children || renderBody || nested);

  // The disclosure chevron leads an expandable row (web: Disclosure); a row without details keeps its place empty.
  const row = (pressed = false) => (
    <View
      style={[
        styles.row,
        activityHeader.compactRow,
        open && activityHeader.open,
        pressed && { backgroundColor: c.pressed },
      ]}
    >
      {body ? (
        <Chevron open={open} size={compactActivityIconSize} color={c.faint} />
      ) : (
        <View style={activityHeader.iconSlot} />
      )}
      {lead ?? <Icon name={icon} size={compactActivityIconSize} color={iconColor} />}
      <View style={{ flex: 1, minWidth: 0 }}>{title}</View>
      <View style={[styles.row, { flexShrink: 0 }]}>
        {aside}
        <ItemStatusIcon status={status} />
      </View>
    </View>
  );

  const content = body ? (
    <>
      <Animated.View ref={header} collapsable={false}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ expanded: open }}
          onPress={() => toggle(() => setOpen(!open))}
          style={activityHeader.compactTarget}
        >
          {({ pressed }) => row(pressed)}
        </Pressable>
      </Animated.View>
      {open && (
        <View style={[activityHeader.body, !grouped && activityHeader.insetBody]}>
          {renderBody ? renderBody() : children}
          {lazy && <LazyItemContent key={lazy.reference.sha256} {...lazy} auto />}
          {nested && <View style={{ gap: 4, borderLeftWidth: 2, borderColor: c.rule, paddingLeft: 12 }}>{nested}</View>}
        </View>
      )}
    </>
  ) : (
    <View style={activityHeader.compactTarget}>{row()}</View>
  );

  return grouped ? content : <ActivitySurface>{content}</ActivitySurface>;
}
