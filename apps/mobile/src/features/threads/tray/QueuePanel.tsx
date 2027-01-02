import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import Animated from "react-native-reanimated";
import { PermissionMode, ui } from "@canopy/contracts";
import { modelDisplayName } from "@canopy/domain/model-name";
import { queuedSteerStatus, queuePreview } from "@canopy/domain/queue";
import { Button, IconButton } from "../../../ui/components";
import { useMotion } from "../../../ui/motion";
import { styles, useColors } from "../../../ui/theme";
import { effortLabel } from "../../models/catalog";
import { permissionLabel } from "../permissions";
import { TrayPanel } from "./ComposerTray";
import { QueueMenu } from "./QueueMenu";
import { QueueSummary } from "./QueueSummary";
import { TrayHeader, TrayIcon } from "./TrayHeader";
import { PickerPopover, usePickerAnchor, type PickerAnchor } from "../../../ui/PickerPopover";
import type { Queue } from "./useQueue";

/** What the message runs with instead of the thread's defaults (web: `overrides`). */
export function overrides(turn: ui.Turn): string[] {
  return [
    turn.model ? modelDisplayName(turn.model) : "",
    turn.effort ? `${effortLabel(turn.effort)} effort` : "",
    turn.permissionMode !== PermissionMode.UNSPECIFIED ? permissionLabel(turn.permissionMode) : "",
  ].filter(Boolean);
}

/**
 * The queued messages in a popover (web: QueuePanel): one row per message in the order they run,
 * with Steer (into the running turn now), Delete and "…" (edit, move, the composer's default while a turn runs).
 * Rows rise in, leave and glide to a new place (`layout`).
 */
export function useQueuePanel({
  queue,
  disabled,
  delivery,
  onDelivery,
  onEdit,
}: {
  queue: Queue;
  disabled: boolean;
  delivery: ui.MessageDelivery;
  onDelivery?: (delivery: ui.MessageDelivery) => void;
  onEdit: (turn: ui.Turn) => void;
}) {
  const c = useColors();
  const anchor = usePickerAnchor();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState<{ id: string; anchor: PickerAnchor }>();
  const { rise, layout } = useMotion();
  const { rows } = queue;
  const label = `${rows.length} queued`;
  const selected = rows.find((t) => t.id === menu?.id);

  const hasRows = rows.length > 0;

  useEffect(() => {
    if (!hasRows) setOpen(false);
  }, [hasRows]);

  return {
    panel: hasRows && (
      <TrayPanel>
        <TrayHeader label={label} triggerRef={anchor} expanded={open} onPress={() => setOpen(true)}>
          <TrayIcon name="queue-list" />
          <Text
            numberOfLines={1}
            style={[styles.meta, { flex: 1, minWidth: 0, color: c.soft, fontVariant: ["tabular-nums"] }]}
          >
            {label}
          </Text>
        </TrayHeader>
      </TrayPanel>
    ),
    menu: (
      <PickerPopover anchor={anchor} visible={open && hasRows} onClose={() => setOpen(false)} title="Queued messages">
        <View style={{ paddingBottom: 4 }}>
          {rows.map((turn) => (
            <Animated.View key={turn.id} entering={rise.entering} exiting={rise.exiting} layout={layout}>
              <QueueRow
                turn={turn}
                fallback={queue.fallback(turn.id)}
                disabled={disabled}
                onSteer={queue.steer ? () => void queue.steer?.(turn) : undefined}
                onDelete={() => void queue.remove(turn)}
                onMore={(trigger) => setMenu({ id: turn.id, anchor: trigger })}
              />
            </Animated.View>
          ))}
        </View>
        <QueueMenu
          anchor={menu?.anchor ?? anchor}
          turn={selected}
          index={selected ? rows.indexOf(selected) : -1}
          count={rows.length}
          hints={selected ? overrides(selected) : []}
          delivery={delivery}
          disabled={disabled}
          onClose={() => setMenu(undefined)}
          onEdit={(turn) => {
            setOpen(false);
            onEdit(turn);
          }}
          onMove={(turn, index) => void queue.move(turn.id, index)}
          onDelivery={onDelivery}
        />
      </PickerPopover>
    ),
  };
}

function QueueRow({
  turn,
  fallback,
  disabled,
  onSteer,
  onDelete,
  onMore,
}: {
  turn: ui.Turn;
  fallback: ui.Steer | undefined;
  disabled: boolean;
  onSteer?: () => void;
  onDelete: () => void;
  onMore: (trigger: PickerAnchor) => void;
}) {
  const c = useColors();
  const moreAnchor = usePickerAnchor();
  const preview = queuePreview(turn);

  return (
    <View style={{ gap: 8, padding: 8, paddingVertical: 12 }}>
      <View style={[styles.row, { alignItems: "flex-start" }]}>
        <TrayIcon name="queue-list" />
        {preview.text ? (
          <Text numberOfLines={3} style={[styles.overlay, { flex: 1, minWidth: 0, color: c.text }]}>
            {preview.text}
          </Text>
        ) : preview.summary ? (
          <QueueSummary preview={preview} />
        ) : null}
        {turn.viaMcp && <Text style={[styles.overlayMeta, { color: c.muted }]}>Via MCP</Text>}
      </View>
      {fallback ? (
        <Text accessibilityLiveRegion="polite" style={[styles.meta, { color: c.warning }]}>
          {queuedSteerStatus(fallback.reason)}
        </Text>
      ) : null}
      <View style={[styles.row, { justifyContent: "flex-end", gap: 8 }]}>
        {preview.text && preview.summary ? <QueueSummary preview={preview} /> : null}
        <View style={{ flex: 1 }} />
        {onSteer ? (
          <Button
            title="Steer"
            variant="ghost"
            icon="arrow-turn-down-right"
            label="Steer into the running turn now"
            disabled={disabled}
            onPress={onSteer}
          />
        ) : null}
        <IconButton icon="trash" label="Delete queued message" disabled={disabled} onPress={onDelete} />
        <IconButton
          icon="ellipsis-horizontal"
          ref={moreAnchor}
          label="More actions"
          onPress={() => onMore(moreAnchor)}
        />
      </View>
    </View>
  );
}
