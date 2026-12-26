import { useState } from "react";
import { Platform, ScrollView, Text, View } from "react-native";
import type { ui } from "@canopy/contracts";
import { formatSize, formatVideoDuration } from "@canopy/domain";
import { useMediaExport } from "./useMediaExport";
import { FullScreenViewer } from "../../ui/FullScreenViewer";
import { Button } from "../../ui/Button";
import { styles, useColors } from "../../ui/theme";
import { NativeVideo } from "./NativeVideo";

export function VideoSummary({ file, audio, onClose }: { file: ui.Attachment; audio: boolean; onClose: () => void }) {
  const c = useColors();
  const [expanded, setExpanded] = useState(false);
  const { busy, error, save, disabled, medium } = useMediaExport(file, audio);

  const content = (
    <View style={[!audio && { flex: 1 }, !expanded && { padding: 16, gap: 12 }]}>
      <NativeVideo file={file} audio={audio} expanded={expanded} onExpandedChange={setExpanded} />
      {expanded ? null : (
        <Text style={[styles.caption, { color: c.muted }]}>
          {[audio && "Audio", formatSize(file.sizeBytes), formatVideoDuration(file.durationMs)]
            .filter(Boolean)
            .join(" · ")}
        </Text>
      )}
      {error ? (
        <Text accessibilityRole="alert" style={[styles.body, { color: c.danger, padding: expanded ? 16 : 0 }]}>
          {error}
        </Text>
      ) : null}
    </View>
  );

  return (
    <FullScreenViewer
      title={file.name}
      onClose={onClose}
      onRequestClose={expanded ? () => setExpanded(false) : onClose}
      supportedOrientations={["portrait", "landscape"]}
      actions={
        <Button
          title={Platform.OS === "android" ? `Save ${medium}` : `Share ${medium}`}
          busy={busy}
          disabled={disabled}
          onPress={() => void save()}
          size="sm"
        />
      }
    >
      {audio ? <ScrollView>{content}</ScrollView> : content}
    </FullScreenViewer>
  );
}
