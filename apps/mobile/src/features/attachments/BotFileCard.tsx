import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { ui } from "@canopy/contracts";
import { formatSize, MAX_ATTACHMENT_FILE_BYTES } from "@canopy/domain";
import { attachmentPreviewKind } from "@canopy/domain/attachment-preview";
import { radius } from "@canopy/ui";
import { useSession } from "../../state/session";
import { IconButton } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import { toast } from "../../ui/Toast";
import { fileFormat } from "./attachment-display";
import { exportFile } from "./export-file";
import { attachmentFailure } from "./failure";

const graphemes = Intl.Segmenter ? new Intl.Segmenter("en", { granularity: "grapheme" }) : undefined;

/** Let the suffix wrap as a unit. Only the leading part of a long name can lose text. */
function fileNameParts(name: string) {
  if (name.length <= 20) return { start: "", end: name };
  const characters = graphemes ? Array.from(graphemes.segment(name), ({ segment }) => segment) : Array.from(name);

  if (characters.length <= 20) return { start: "", end: name };
  const suffix = /(?:(?:^|[-_ .])(?:v|rev)\d+(?:\.\d+)*)?\.[a-z0-9]{1,15}$/i.exec(name)?.[0] ?? "";
  const boundary = characters.slice(-20, -10).findLastIndex((character) => /[-_ .]/.test(character));
  const tail = characters.slice(boundary < 0 ? -16 : boundary - 19).join("");
  const end = suffix.length > tail.length ? suffix : tail;

  // On Hermes without Segmenter, leave complex character boundaries to native text layout.
  if (!graphemes && !/^[\u0020-\u007e]/.test(end)) return undefined;

  return { start: name.slice(0, -end.length), end };
}

function FileName({ name }: { name: string }) {
  const c = useColors();
  const { body } = useTypography();
  const title = [body, weightedFont(body.fontFamily, "medium"), s.name, { color: c.text }];
  const parts = fileNameParts(name);

  if (!parts)
    return (
      <Text numberOfLines={1} ellipsizeMode="middle" style={title}>
        {name}
      </Text>
    );

  return (
    <View style={s.wrap}>
      {parts.start ? (
        <Text numberOfLines={1} style={title}>
          {parts.start}
        </Text>
      ) : null}
      <Text style={title}>{parts.end}</Text>
    </View>
  );
}

function ExportFileButton({ file, label }: { file: ui.Attachment; label: string }) {
  const { client } = useSession();
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const android = Platform.OS === "android";
  const tooLarge = file.sizeBytes > BigInt(MAX_ATTACHMENT_FILE_BYTES);
  useEffect(() => () => request.current?.abort(), [client, file.id]);

  async function save() {
    if (!client || tooLarge || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);

    try {
      const { data, mimeType } = await client.api.getAttachment(
        { attachmentId: file.id },
        { signal: controller.signal },
      );

      if (controller.signal.aborted) return;

      if (data.length > MAX_ATTACHMENT_FILE_BYTES) throw new Error("File too large");
      await exportFile(file.name, data, mimeType);
    } catch (error) {
      if (
        controller.signal.aborted ||
        (error instanceof Error && "code" in error && error.code === "ERR_PICKER_CANCELLED")
      )
        return;
      const failure = android ? "Could not save the file. Try again." : "Could not share the file. Try again.";
      toast(attachmentFailure(error, failure));
    } finally {
      request.current = null;
      setBusy(false);
    }
  }

  return (
    <IconButton
      icon={android ? "arrow-down-tray" : "share"}
      label={`${android ? "Save" : "Share"} file ${label}`}
      disabled={!client || tooLarge}
      busy={busy}
      onPress={() => void save()}
    />
  );
}

export function BotFileCard({
  file,
  label,
  onOpen,
  onLongPress,
}: {
  file: ui.Attachment;
  label?: string | undefined;
  onOpen: () => void;
  onLongPress?: (() => void) | undefined;
}) {
  const c = useColors();
  const type = useTypography();
  const format = fileFormat(file.name, file.mimeType);
  const kind = attachmentPreviewKind(file) === "markdown" ? "Markdown" : format.label;
  const size = formatSize(file.sizeBytes).replace(" ", "\u00a0");
  const fileLabel = label ? `${file.name}, ${label}` : file.name;

  return (
    <View style={[styles.row, s.card, { backgroundColor: c.surface, borderColor: c.ring }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open file ${fileLabel}, ${kind}, ${size}`}
        accessibilityHint={onLongPress && "Long press for message actions"}
        onPress={onOpen}
        onLongPress={onLongPress}
        style={({ pressed }) => [styles.row, s.preview, pressed && { backgroundColor: c.pressed }]}
      >
        <Icon name={format.icon} size={20} color={c.icon} />
        <View style={s.details}>
          <FileName name={file.name} />
          <View style={s.metadata}>
            <Text style={[type.small, s.meta, { color: c.muted }]}>
              {kind} · {size}
            </Text>
            {label && <Text style={[type.small, s.meta, { color: c.muted }]}>{label}</Text>}
          </View>
        </View>
      </Pressable>
      <ExportFileButton file={file} label={fileLabel} />
    </View>
  );
}

const s = StyleSheet.create({
  card: { maxWidth: "100%", gap: 4, paddingEnd: 4, borderRadius: radius.lg, borderWidth: 1 },
  preview: {
    minHeight: 48,
    minWidth: 0,
    flexShrink: 1,
    paddingStart: 10,
    paddingEnd: 4,
    paddingVertical: 6,
    borderRadius: radius.lg - 1,
  },
  details: { minWidth: 0, maxWidth: 288, flexShrink: 1 },
  wrap: { flexDirection: "row", flexWrap: "wrap" },
  name: { maxWidth: "100%" },
  metadata: { flexDirection: "row", flexWrap: "wrap", columnGap: 12 },
  meta: { fontVariant: ["tabular-nums"] },
});
