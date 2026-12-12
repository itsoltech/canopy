import { useMemo, useState, useImperativeHandle, type Ref } from "react";
import { Pressable, Text, View } from "react-native";
import type { ui } from "@canopy/contracts";
import { attachmentPreviewKind } from "@canopy/domain/attachment-preview";
import { AudioAttachment, useInlineAudio } from "./AudioAttachment";
import { Icon } from "../../ui/Icon";
import { styles, useColors } from "../../ui/theme";
import { ImagePreview } from "./ImagePreview";
import { AttachmentViewer } from "./AttachmentViewer";
import { ImageViewer } from "./ImageViewer";
import { VideoAttachment } from "./VideoAttachment";
import { fileFormat, storedAttachmentKind } from "./attachment-display";

/** Images open in one viewer, so a message's images swipe from one to the next. */
export function MessageAttachments({
  files,
  audioRef,
  pending,
  align = "end",
}: {
  files: readonly ui.Attachment[];
  pending: boolean;
  audioRef?: Ref<(id: string) => void>;
  align?: "start" | "end";
}) {
  const c = useColors();
  const { active, play, stop } = useInlineAudio();
  useImperativeHandle(audioRef, () => play, [play]);
  const [selected, setSelected] = useState<ui.Attachment>();
  const [image, setImage] = useState<number>();

  const images = useMemo(
    () =>
      files
        .filter((file) => storedAttachmentKind(file) === "image")
        .map((file) => ({ key: file.id, source: { kind: "attachment" as const, file }, name: file.name })),
    [files],
  );

  return (
    <View
      style={[
        styles.row,
        {
          flexWrap: "wrap",
          justifyContent: align === "end" ? "flex-end" : "flex-start",
          gap: 4,
          opacity: pending ? 0.7 : 1,
          maxWidth: "100%",
        },
      ]}
    >
      {files.map((file) => {
        const kind = storedAttachmentKind(file);

        if (kind === "file" && attachmentPreviewKind(file) === "audio")
          return (
            <AudioAttachment
              key={file.id}
              file={file}
              active={active === file.id}
              onPlay={() => play(file.id)}
              onStop={stop}
            />
          );
        const format = fileFormat(file.name, file.mimeType);

        return kind === "video" ? (
          <VideoAttachment key={file.id} file={file} />
        ) : kind === "image" ? (
          <ImagePreview
            key={file.id}
            source={{ kind: "attachment", file }}
            name={file.name}
            width={file.width}
            height={file.height}
            onOpen={() => setImage(images.findIndex((item) => item.key === file.id))}
          />
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={() => setSelected(file)}
            key={file.id}
            accessibilityLabel={`Open file ${file.name}`}
            style={[
              styles.row,
              { gap: 4, maxWidth: "100%", paddingHorizontal: 6, borderRadius: 6, backgroundColor: c.inset },
            ]}
          >
            <Icon name={format.icon} size={12} />
            <Text numberOfLines={1} style={[styles.caption, { color: c.body, maxWidth: 180, flexShrink: 1 }]}>
              {file.name}
            </Text>
          </Pressable>
        );
      })}
      {selected && <AttachmentViewer file={selected} onClose={() => setSelected(undefined)} />}
      {image !== undefined && images[image] ? (
        <ImageViewer images={images} index={image} onIndexChange={setImage} onClose={() => setImage(undefined)} />
      ) : null}
    </View>
  );
}
