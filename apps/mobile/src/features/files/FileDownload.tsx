import { ActivityIndicator, Platform, Text, View } from "react-native";
import { formatBytes } from "@canopy/domain/format";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import { fileFormat } from "../attachments/attachment-display";
import type { FileTransfer } from "./useFileTransfer";

export function TransferStatus({ transfer }: { transfer: FileTransfer }) {
  const c = useColors();
  const { error, progress } = transfer;

  if (error)
    return (
      <Text accessibilityRole="alert" style={[styles.body, { color: c.muted }]}>
        {error}
      </Text>
    );

  if (progress === undefined || progress === 100) return null;

  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <ActivityIndicator color={c.muted} />
      <Text style={[styles.body, { color: c.soft, flex: 1, fontVariant: ["tabular-nums"] }]}>
        Downloading {progress}%
      </Text>
      <Button title="Cancel" size="sm" reserveTouchTarget variant="ghost" onPress={transfer.cancel} />
    </View>
  );
}

export function FileDownload({
  name,
  mime,
  size,
  transfer,
}: {
  name: string;
  mime: string;
  size: bigint;
  transfer: FileTransfer;
}) {
  const c = useColors();
  const type = useTypography();
  const format = fileFormat(name, mime);
  const extension = /\.([a-z0-9]{1,10})$/i.exec(name)?.[1];
  const label = format.label === "File" && extension ? extension.toUpperCase() : format.label;

  return (
    <View style={{ paddingVertical: 28, gap: 20 }}>
      <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
        <Icon name={format.icon} size={32} color={c.icon} />
        <View style={{ flex: 1, gap: 4 }}>
          <Text selectable style={[type.body, weightedFont(type.body.fontFamily, "medium"), { color: c.text }]}>
            {name}
          </Text>
          <Text style={[type.small, { color: c.muted }]}>
            {label} · {formatBytes(size)}
          </Text>
        </View>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        {transfer.preview && (
          <Button
            title={Platform.OS === "android" ? "Open with…" : "Preview"}
            variant="primary"
            reserveTouchTarget
            onPress={transfer.preview}
            disabled={transfer.disabled}
          />
        )}
        <Button
          title="Download"
          icon="arrow-down-tray"
          variant={transfer.preview ? "secondary" : "primary"}
          reserveTouchTarget
          disabled={transfer.disabled}
          onPress={transfer.download}
        />
      </View>
    </View>
  );
}
