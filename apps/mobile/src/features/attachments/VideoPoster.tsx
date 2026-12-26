import type { ui } from "@canopy/contracts";
import { Image, StyleSheet, View } from "react-native";
import { useAppActive } from "../../ui/active";
import { useColors } from "../../ui/theme";
import { VideoGlyph } from "./VideoControlBar";
import { useImage } from "./useImage";

/** The viewer can reuse the tile's cached frame without competing with playback for bandwidth. */
export function VideoPoster({
  file,
  visible = true,
  showPlay = true,
}: {
  file: ui.Attachment;
  visible?: boolean;
  showPlay?: boolean;
}) {
  const c = useColors();
  const active = useAppActive();
  const image = useImage({ kind: "video", file }, true, active && visible && showPlay);

  if (!showPlay && !image.uri) return null;

  return (
    <View style={[layout.frame, { backgroundColor: showPlay ? c.well : "#09090b" }]}>
      {image.uri ? (
        <Image
          source={{ uri: image.uri }}
          resizeMode="contain"
          fadeDuration={0}
          style={StyleSheet.absoluteFill}
          accessible={false}
        />
      ) : null}
      {showPlay ? (
        <View style={layout.play}>
          <VideoGlyph name="play" />
        </View>
      ) : null}
    </View>
  );
}

const layout = StyleSheet.create({
  frame: { flex: 1, alignItems: "center", justifyContent: "center" },
  play: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#09090bbd",
  },
});
