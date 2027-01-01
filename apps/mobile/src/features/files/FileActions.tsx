import { useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { Button } from "../../ui/Button";
import { MinimumTouchTarget } from "../../ui/density";
import { Icon } from "../../ui/Icon";
import { PickerSheet, type PickerSection } from "../../ui/Picker";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { useColors, useTypography, weightedFont } from "../../ui/theme";
import { toast } from "../../ui/Toast";
import { copyText } from "../viewers/useCopyText";
import type { ThreadFileState } from "./file-state";
import type { FileConfirmationKind } from "./FileConfirmation";

type FileAction = "download" | "reload" | "copyPath" | "copyText" | "keep" | FileConfirmationKind;

async function copy(value: string, message: string) {
  const copied = await copyText(value);

  // Android 13 and later show a system clipboard preview over the toast.
  if (copied && (Platform.OS !== "android" || Platform.Version < 33)) toast(message);
}

function fileSections(viewer: ThreadFileState, canKeep: boolean, changedOnDisk: boolean): PickerSection<FileAction>[] {
  const options: PickerSection<FileAction>["options"] = [];

  if (canKeep) options.push({ value: "keep", label: "Keep tab", icon: "star" });

  if (viewer.file && !viewer.dirty)
    options.push({ value: "download", label: "Download file", icon: "arrow-down-tray" });

  if (!viewer.dirty) options.push({ value: "reload", label: "Reload", icon: "arrow-path" });

  if (viewer.file && !viewer.file.binary)
    options.push({
      value: "copyText",
      label: viewer.dirty ? "Copy changes" : viewer.file.truncated ? "Copy preview" : "Copy text",
      icon: "clipboard-document",
    });
  options.push({ value: "copyPath", label: "Copy path", icon: "copy" });

  const sections: PickerSection<FileAction>[] = [{ options }];

  if (viewer.dirty)
    sections.push({
      options: [{ value: "discard", label: "Discard changes", icon: "arrow-uturn-left", tone: "danger" }],
    });
  else if (viewer.file?.sha256 && !changedOnDisk)
    sections.push({ options: [{ value: "delete", label: "Delete file", icon: "trash", tone: "danger" }] });

  return sections;
}

export function FileActions({
  viewer,
  path,
  changedOnDisk,
  onConfirm,
  onDownload,
  transferring,
  onKeep,
}: {
  viewer: ThreadFileState;
  path: string;
  changedOnDisk: boolean;
  onDownload: () => void;
  transferring: boolean;
  onConfirm: (kind: FileConfirmationKind) => void;
  onKeep?: () => void;
}) {
  const c = useColors();
  const type = useTypography();
  const anchor = usePickerAnchor();
  const [open, setOpen] = useState(false);
  const download = useRef<ThreadFileState["file"]>(undefined);
  const disabled = viewer.busy || viewer.loading || transferring;
  const detail = viewer.file?.relativePath || path;

  function select(action: FileAction) {
    if (disabled) return;

    if (action === "download") download.current = viewer.file;
    else if (action === "keep") onKeep?.();
    else if (action === "reload") viewer.reload();
    else if (action === "copyPath") void copy(path, "Path copied");
    else if (action === "copyText") void copy(viewer.draft, "Text copied");
    else onConfirm(action);
  }

  return (
    <View style={s.bar}>
      <View style={s.path}>
        {/* Android wraps selectable text even when constrained to a single line. */}
        <Text
          selectable={Platform.OS === "ios"}
          onLongPress={Platform.OS === "android" ? () => void copy(detail, "Path copied") : undefined}
          numberOfLines={1}
          ellipsizeMode="head"
          style={[type.caption, Platform.OS === "android" && s.androidPath, { color: c.muted }]}
        >
          {detail}
        </Text>
        {viewer.dirty && (
          <Text accessibilityLiveRegion="polite" style={[type.caption, { color: c.soft }]}>
            Unsaved
          </Text>
        )}
      </View>
      {viewer.dirty && (
        <Button
          title="Save"
          label="Save file"
          icon="check"
          size="sm"
          variant="primary"
          reserveTouchTarget
          busy={viewer.busy}
          disabled={changedOnDisk || viewer.readOnly || viewer.loading}
          onPress={() => void viewer.save()}
        />
      )}
      <Pressable
        ref={anchor}
        accessibilityRole="button"
        accessibilityLabel="File actions"
        accessibilityState={{ expanded: open, disabled }}
        disabled={disabled}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          s.menu,
          { backgroundColor: pressed ? c.pressed : "transparent", opacity: disabled ? 0.5 : 1 },
        ]}
      >
        <Text style={[type.small, weightedFont(type.small.fontFamily, "medium"), { color: c.soft }]}>File</Text>
        <Icon name="chevron-down" color={c.icon} />
      </Pressable>
      <MinimumTouchTarget value={48}>
        <PickerSheet
          anchor={anchor}
          title="File actions"
          visible={open}
          onClose={() => setOpen(false)}
          onDismiss={() => {
            if (!download.current) return;
            const file = download.current;
            download.current = undefined;

            if (viewer.file === file && !viewer.dirty && !disabled) onDownload();
          }}
          sections={open ? fileSections(viewer, Boolean(onKeep), changedOnDisk) : []}
          onSelect={select}
        />
      </MinimumTouchTarget>
    </View>
  );
}

const s = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48 },
  path: { flex: 1, minWidth: 0 },
  // Keep short paths at the leading edge and the last glyph of a truncated extension visible.
  androidPath: { alignSelf: "flex-start", maxWidth: "100%", textAlign: "right" },
  menu: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingHorizontal: 4,
    minWidth: 48,
    minHeight: 48,
    borderRadius: 8,
  },
});
