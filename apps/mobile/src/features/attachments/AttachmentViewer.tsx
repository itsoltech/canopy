import { modelFormat } from "@canopy/domain/thread-files";
import { ModelPreview } from "../models3d/ModelPreview";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Platform, Text, View } from "react-native";
import type { ui } from "@canopy/contracts";
import { MAX_ATTACHMENT_FILE_BYTES, MAX_ATTACHMENT_FILE_MIB } from "@canopy/domain";
import { formatBytes } from "@canopy/domain/format";
import { attachmentPreviewKind } from "@canopy/domain/attachment-preview";
import { useSession } from "../../state/session";
import { Button } from "../../ui/Button";
import { FullScreenViewer } from "../../ui/FullScreenViewer";
import { styles, useColors } from "../../ui/theme";
import { TextViewer } from "../viewers/TextViewer";
import { exportFile } from "./export-file";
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

function SaveFile({
  file,
  data,
  disabled,
  failed,
}: {
  file: ui.Attachment;
  data?: Uint8Array;
  disabled: boolean;
  failed: (message: string) => void;
}) {
  const { client } = useSession();
  const [busy, setBusy] = useState(false);
  const { id, mimeType } = file;

  async function save() {
    if (!client || busy) return;
    setBusy(true);

    try {
      const bytes = data ?? (await client.api.getAttachment({ attachmentId: id })).data;

      if (bytes.length > MAX_ATTACHMENT_FILE_BYTES) throw new Error("File too large");
      await exportFile(file.name, bytes, mimeType);
    } catch {
      failed("Could not export the file. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      title={Platform.OS === "android" ? "Save file" : "Share file"}
      busy={busy}
      disabled={disabled || !client}
      onPress={() => void save()}
      size="sm"
    />
  );
}

function FileViewer({ file, onClose }: { file: ui.Attachment; onClose: () => void }) {
  const { client } = useSession();
  const c = useColors();
  const [data, setData] = useState<Uint8Array>();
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
    if (!client || tooLarge || model) return;
    const controller = new AbortController();
    setError("");
    setText(undefined);
    setLoaded(false);

    if (previewable) {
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
    }

    void client.api
      .getAttachment({ attachmentId: id }, { signal: controller.signal })
      .then((response) => {
        if (controller.signal.aborted) return;

        if (response.data.length > MAX_ATTACHMENT_FILE_BYTES) throw new Error("File too large");
        setData(response.data);
        setLoaded(true);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted)
          setError(attachmentFailure(cause, "Could not load the file. Check the connection, then retry."));
      });

    return () => controller.abort();
  }, [client, id, mimeType, tooLarge, retry, previewable, file, connection, model]);

  const action = <SaveFile file={file} data={data} disabled={(!loaded && !model) || tooLarge} failed={setError} />;

  if (model && !tooLarge)
    return (
      <FullScreenViewer title={file.name} onClose={onClose} actions={action}>
        {error && (
          <Text accessibilityRole="alert" style={[styles.body, { color: c.danger }]}>
            {error}
          </Text>
        )}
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
        attachment
        markdown={kind === "markdown"}
        notice={`${formatBytes(file.sizeBytes)}${truncated ? " · Showing up to 128 KB and 2,000 lines. Save or share for the full file." : ""}`}
      />
    );

  return (
    <FullScreenViewer title={file.name} onClose={onClose} actions={action}>
      <View style={{ padding: 20, gap: 12 }}>
        <Text style={[styles.body, { color: c.text }]}>
          {formatBytes(file.sizeBytes)} · {mimeType}
        </Text>
        {tooLarge ? (
          <Text accessibilityRole="alert" style={[styles.body, { color: c.muted }]}>
            {`This file exceeds the ${MAX_ATTACHMENT_FILE_MIB} MiB limit. Attach a smaller file to view it.`}
          </Text>
        ) : error ? (
          <>
            <Text accessibilityRole="alert" style={[styles.body, { color: c.danger }]}>
              {error}
            </Text>
            <Button title="Retry" onPress={() => setRetry((n) => n + 1)} />
          </>
        ) : !loaded ? (
          <ActivityIndicator accessibilityLabel="Loading file" color={c.muted} />
        ) : (
          <Text style={[styles.body, { color: c.muted }]}>
            {previewable
              ? "No text preview. Save or share the file to open it."
              : "Save or share this file to open it in another app."}
          </Text>
        )}
      </View>
    </FullScreenViewer>
  );
}
