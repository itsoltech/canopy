import { useState, type ReactNode } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native";
import { useIsFocused } from "expo-router";
import type { ui } from "@canopy/contracts";
import type { TimelineView } from "@canopy/domain/timeline-view";
import { useSession } from "../../state/session";
import { Button, IconButton } from "../../ui/Button";
import { FullScreenViewer } from "../../ui/FullScreenViewer";
import { Switch } from "../../ui/Switch";
import { styles, useColors } from "../../ui/theme";
import { usePreview, type Cut, type Position, type Reader } from "./usePreview";
import { useLayers } from "./useLayers";
import { Playback, usePlayback } from "./Playback";
import { Timeline } from "./Timeline";
import { frameLabel, previewCitation } from "./citation";

type Cite = (quote: ui.Quote) => void;

interface Target {
  threadId: string;
  command: TimelineView;
  onCite?: Cite | undefined;
}

interface Props extends Target {
  children?: ReactNode;
  onClose: () => void;
  following?: boolean;
  onFollow?: ((value: boolean) => void) | undefined;
}

/** Nothing is fetched until a user opens the viewer. */
export function CreativeViewer({ children, onClose, following = false, onFollow, ...target }: Props) {
  const { client, active } = useSession();
  const focused = useIsFocused();
  const c = useColors();

  return (
    <FullScreenViewer
      title="Creative"
      onClose={onClose}
      closeLabel="Close timeline"
      supportedOrientations={["portrait", "portrait-upside-down", "landscape-left", "landscape-right"]}
      actions={
        onFollow && (
          <View style={styles.row}>
            <Text style={[styles.meta, { color: c.muted }]}>Follow agent</Text>
            <Switch size="sm" label="Follow agent" value={following} onChange={onFollow} />
          </View>
        )
      }
    >
      {client && active && focused ? (
        <Preview key={target.command.path} api={client.api} {...target} />
      ) : (
        <Text style={[styles.body, layout.notice, { color: c.muted }]}>Reconnect to open the timeline.</Text>
      )}
      {children}
    </FullScreenViewer>
  );
}

function Preview({ api, threadId, command, onCite }: Target & { api: Reader }) {
  const session = usePreview(api, threadId, command);
  const c = useColors();
  const { cut, pending, error } = session;
  const preview = cut?.preview;

  const versions = preview && (
    <View style={[layout.bar, { borderColor: c.rule }]}>
      <View style={layout.name}>
        <Text numberOfLines={1} style={[styles.label, { color: c.text }]}>
          {preview.composition}
        </Text>
        <Text numberOfLines={1} style={[styles.caption, { color: c.muted }]}>
          {preview.caption ?? `${preview.width} × ${preview.height} · ${preview.fps} fps`}
        </Text>
      </View>
      {(preview.previous || session.newer) && (
        <>
          <IconButton
            icon="chevron-left"
            label="Show previous version"
            disabled={pending || !preview.previous}
            onPress={() => session.change("older")}
          />
          <Text style={[styles.caption, { color: c.muted }]}>{preview.revision.slice(0, 8)}</Text>
          <IconButton
            icon="chevron-right"
            label="Show next version"
            disabled={pending || !session.newer}
            onPress={() => session.change("newer")}
          />
        </>
      )}
      <IconButton icon="arrow-path" label="Load latest version" busy={pending} onPress={session.latest} />
    </View>
  );

  return (
    <View style={styles.fill}>
      {error ? (
        <View style={[styles.row, layout.notice]}>
          <Text accessibilityRole="alert" style={[styles.meta, layout.name, { color: c.danger }]}>
            {error}
          </Text>
          <Button size="sm" title="Retry" disabled={pending} onPress={session.retry} />
        </View>
      ) : null}
      {cut ? (
        <Review
          key={cut.uri}
          api={api}
          threadId={threadId}
          command={command}
          cut={cut}
          versions={versions}
          remember={session.remember}
          retry={session.reopen}
          onCite={onCite}
        />
      ) : pending ? (
        <ActivityIndicator style={styles.fill} accessibilityLabel="Opening the timeline" color={c.muted} />
      ) : null}
    </View>
  );
}

interface ReviewProps extends Target {
  api: Reader;
  cut: Cut;
  versions: ReactNode;
  remember: (at: Position) => void;
  retry: () => void;
}

function Review({ api, threadId, command, cut, remember, retry, onCite, versions }: ReviewProps) {
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  const wide = width >= 520 && width > height;
  const { preview } = cut;
  const c = useColors();
  const rows = useLayers(api, threadId, command.path, preview);
  // Bound the inner native scroller independently of its virtual content size.
  const minimum = (wide ? 0 : 176) + 228 + (rows.failed ? 64 : 0);
  const video = usePlayback(cut, remember);
  const { selection, frame } = video;

  function cite() {
    video.pause();
    onCite?.(previewCitation(threadId, command.path, preview, { frame, selection }));
  }

  return (
    <ScrollView
      style={styles.fill}
      onLayout={({ nativeEvent }) => setSize(nativeEvent.layout)}
      contentContainerStyle={[{ height: Math.max(minimum, height) }, wide && layout.horizontal]}
      contentInsetAdjustmentBehavior="never"
      nestedScrollEnabled
      bounces={false}
    >
      <View
        style={[
          wide ? layout.left : layout.top,
          !wide && { maxHeight: Math.max(176, (width * preview.height) / preview.width + 92) },
        ]}
      >
        {versions}
        <Playback video={video} cut={cut} retry={retry} />
      </View>
      <View style={[layout.editor, !wide && { minHeight: minimum - 176 }]}>
        <Timeline
          preview={preview}
          layers={rows.layers}
          layerCount={rows.count}
          frame={frame}
          selection={selection}
          onSeek={video.seek}
          onSelect={video.select}
        />
        {rows.failed || preview.layers === "unavailable" ? (
          <Text style={[styles.caption, layout.notice, { color: c.muted }]}>
            {rows.failed
              ? "Some layers could not load. Reload the preview."
              : "Layer details unavailable. Select frames on the timeline."}
          </Text>
        ) : null}
        <View style={[layout.footer, { borderColor: c.rule }]}>
          <View style={layout.name}>
            {selection?.layer ? (
              <Text style={[styles.meta, { color: c.text }]} numberOfLines={1}>
                {selection.layer.name}
              </Text>
            ) : null}
            <Text numberOfLines={1} style={[styles.meta, { color: c.muted }]}>
              {frameLabel(frame, selection)}
            </Text>
          </View>
          {rows.loading && <ActivityIndicator accessibilityLabel="Loading layers" color={c.muted} />}
          {selection && <IconButton icon="x-mark" size="sm" label="Clear selection" onPress={() => video.select()} />}
          {onCite && <Button size="sm" title={selection ? "Cite selection" : "Cite frame"} onPress={cite} />}
        </View>
      </View>
    </ScrollView>
  );
}

const layout = StyleSheet.create({
  horizontal: { flexDirection: "row" },
  left: { flex: 1, minWidth: 0 },
  top: { flex: 1, minHeight: 176 },
  editor: { flex: 1, minWidth: 0 },
  bar: {
    minHeight: 48,
    paddingLeft: 12,
    paddingRight: 4,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  name: { flex: 1, minWidth: 0 },
  footer: {
    minHeight: 48,
    paddingHorizontal: 10,
    flexDirection: "row",
    gap: 4,
    alignItems: "center",
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  notice: { paddingVertical: 6, paddingHorizontal: 12 },
});
