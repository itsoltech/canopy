import { useCallback, useEffect, useState } from "react";
import { AppState, Platform, Pressable, Text, View } from "react-native";
import { useNavigation } from "expo-router";
import type { ui } from "@canopy/contracts";
import { formatSize, formatVideoDuration } from "@canopy/domain";
import { IconButton } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { styles, useColors } from "../../ui/theme";
import { NativeVideo } from "./NativeVideo";
import { useMediaExport } from "./useMediaExport";

// Only the last requested inline recording owns a stream, even across message lists.
let release: (() => void) | undefined;

export function useInlineAudio() {
  const [active, setActive] = useState<string>();

  const stop = useCallback(() => {
    setActive(undefined);

    if (release === stop) release = undefined;
  }, []);

  const play = useCallback(
    (id: string) => {
      release?.();
      release = stop;
      setActive(id);
    },
    [stop],
  );

  useEffect(
    () => () => {
      if (release === stop) release = undefined;
    },
    [stop],
  );

  return { active, play, stop };
}

function InlinePlayer({ file, onStop }: { file: ui.Attachment; onStop: () => void }) {
  const navigation = useNavigation();
  useEffect(() => navigation.addListener("blur", onStop), [navigation, onStop]);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") onStop();
    });

    return () => subscription.remove();
  }, [onStop]);

  return <NativeVideo file={file} audio autoPlay expanded={false} />;
}

export function AudioAttachment({
  file,
  active,
  onPlay,
  onStop,
}: {
  file: ui.Attachment;
  active: boolean;
  onPlay: () => void;
  onStop: () => void;
}) {
  const c = useColors();
  const { busy, error, save, disabled } = useMediaExport(file, true);
  const android = Platform.OS === "android";

  return (
    <View
      style={{
        width: 288,
        maxWidth: "100%",
        backgroundColor: c.inset,
        borderRadius: 10,
        paddingHorizontal: 6,
        paddingVertical: 4,
      }}
    >
      <View style={styles.row}>
        <Pressable
          style={({ pressed }) => [
            styles.row,
            { flex: 1, minHeight: 44, gap: 8, paddingHorizontal: 6, opacity: pressed ? 0.65 : 1 },
          ]}
          onPress={active ? onStop : onPlay}
          accessibilityRole="button"
          accessibilityLabel={`${active ? "Close audio player" : "Play audio"} ${file.name}`}
        >
          <Icon name={active ? "x-mark" : "play"} size={20} color={c.text} />
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} ellipsizeMode="middle" style={[styles.caption, { color: c.text }]}>
              {file.name}
            </Text>
            <Text numberOfLines={1} style={[styles.meta, { color: c.muted }]}>
              {[formatVideoDuration(file.durationMs), formatSize(file.sizeBytes)].filter(Boolean).join(" · ")}
            </Text>
          </View>
        </Pressable>
        <IconButton
          icon={android ? "arrow-down-tray" : "share"}
          label={`${android ? "Save" : "Share"} audio ${file.name}`}
          disabled={disabled}
          busy={busy}
          onPress={() => void save()}
        />
      </View>
      {active ? <InlinePlayer file={file} onStop={onStop} /> : null}
      {error ? (
        <Text accessibilityRole="alert" style={[styles.caption, { color: c.danger }]}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}
