import { StyleSheet } from "react-native";
import { createContext } from "react";
import { styles } from "../../ui/theme";

const edgeWidth = 2;
const compactTouchInset = 2;
const radius = 6;
const body = { paddingHorizontal: 8, paddingTop: 4, paddingBottom: 8, gap: 8, minWidth: 0 };

export const compactActivityIconSize = 14;

/** Matches the web activity header without changing its insets when status changes. */
export const activityHeader = StyleSheet.create({
  compact: { paddingLeft: edgeWidth, minWidth: 0 },
  compactSurface: {
    ...StyleSheet.absoluteFill,
    top: compactTouchInset,
    bottom: compactTouchInset,
    borderLeftWidth: edgeWidth,
    borderRadius: radius,
  },
  compactTarget: { paddingVertical: compactTouchInset },
  compactRow: { borderRadius: radius, paddingHorizontal: 8, paddingVertical: 8, minHeight: 44 - 2 * compactTouchInset },
  title: styles.workMeta,
  iconSlot: { width: compactActivityIconSize },
  body,
  insetBody: { paddingBottom: body.paddingBottom + compactTouchInset },
  open: { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
});

/** Stable group membership, without adding state to individual rows. */
export const ActivityGroup = createContext(false);
