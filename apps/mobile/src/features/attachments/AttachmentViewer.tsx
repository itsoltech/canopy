import { modelFormat } from "@canopy/domain/thread-files";
import { ModelPreview } from "../models3d/ModelPreview";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, Text } from "react-native";
import type { ui } from "@canopy/contracts";
import { MAX_ATTACHMENT_FILE_BYTES } from "@canopy/domain";
import { formatBytes } from "@canopy/domain/format";
import { attachmentPreviewKind } from "@canopy/domain/attachment-preview";
import { useSession } from "../../state/session";
import { Button } from "../../ui/Button";
import { FullScreenViewer } from "../../ui/FullScreenViewer";
import { styles, useColors } from "../../ui/theme";
import { TextViewer } from "../viewers/TextViewer";
import { FileDownload, TransferStatus } from "../files/FileDownload";
import { useFileTransfer } from "../files/useFileTransfer";
import { ImageViewer } from "./ImageViewer";
import { readAttachmentPreview } from "./preview";
import { attachmentFailure } from "./failure";
import { useAttachmentConnection } from "./useAttachmentConnection";
import { VideoSummary } from "./VideoSummary";
import { storedAttachmentKind } from "./attachment-display";

export function AttachmentViewer({ file, onClose }: { file: ui.Attachment; onClose: () => void }) {
  const kind = storedAttachmentKind(file);
  const audio = kind === "file" && attachmentPreviewKind(file) === "audio";

  if (kind === "video" || audio) return <VideoSummary file={file} audio={audio} onClose={onClose} />;

  return kind === "image" ? (
    <ImageViewer images={[{ key: file.id, source: { kind: "attachment", file }, name: file.name }]} onClose={onClose} />
  ) : (
    <FileViewer file={file} onClose={onClose} />
  );
}

function FileViewer({ file, onClose }: { file: ui.Attachment; onClose: () => void }) {
  const { client } = useSession();
  const c = useColors();
  const transfer = useFileTransfer(file);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [text, setText] = useState<string>();
  const [truncated, setTruncated] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const kind = attachmentPreviewKind(file);
  const model = useMemo(() => (modelFormat(file.name) ? { attachment: file } : undefined), [file]);
  const previewable = kind === "text" || kind === "markdown";
  const tooLarge = file.sizeBytes > BigInt(MAX_ATTACHMENT_FILE_BYTES);
  const { id, mimeType } = file;
  const connection = useAttachmentConnection(id);

  useEffect(() => {
    if (!client || model || !previewable) return;
    const controller = new AbortController();
    setError("");
    setText(undefined);
    setLoaded(false);

    void readAttachmentPreview(client.api, file)
      .then((preview) => {
        if (controller.signal.aborted) return;
        setText(preview.text);
        setTruncated(preview.truncated);
        setLoaded(true);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted)
          setError(attachmentFailure(cause, "Could not load the preview. Check the connection, then retry."));
      });

    return () => controller.abort();
  }, [client, retry, previewable, file, connection, model]);

  const action = <Button title="Download" size="sm" onPress={transfer.download} disabled={transfer.disabled} />;

  if (model && !tooLarge)
    return (
      <FullScreenViewer title={file.name} onClose={onClose} actions={action}>
        <TransferStatus transfer={transfer} />
        <ModelPreview key={connection} source={model} />
      </FullScreenViewer>
    );

  if (text !== undefined && !error)
    return (
      <TextViewer
        text={text}
        threadId=""
        label={file.name}
        onClose={onClose}
        extraActions={action}
        toolbar={<TransferStatus transfer={transfer} />}
        attachment
        markdown={kind === "markdown"}
        notice={`${formatBytes(file.sizeBytes)}${truncated ? " · Showing up to 128 KB and 2,000 lines. Download the full file to read more." : ""}`}
      />
    );

  return (
    <FullScreenViewer title={file.name} onClose={onClose}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
        {error ? (
          <>
            <Text accessibilityRole="alert" style={[styles.body, { color: c.danger }]}>
              {error}
            </Text>
            <Button title="Retry" onPress={() => setRetry((n) => n + 1)} />
          </>
        ) : previewable && !loaded ? (
          <ActivityIndicator accessibilityLabel="Loading file" color={c.muted} />
        ) : null}
        {(!previewable || loaded || error) && (
          <FileDownload name={file.name} mime={mimeType} size={file.sizeBytes} transfer={transfer} />
        )}
        <TransferStatus transfer={transfer} />
      </ScrollView>
    </FullScreenViewer>
  );
}
