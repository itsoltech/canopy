import type { ReactNode } from "react";
import { ActivityIndicator, ScrollView, Text, View } from "react-native";
import { Button } from "../../ui/Button";
import { TextInput } from "../../ui/TextInput";
import { styles, useColors, useTypography } from "../../ui/theme";
import { FileDownload, TransferStatus } from "./FileDownload";
import type { FileTransfer } from "./useFileTransfer";
import { FileLookup } from "./FileLookup";
import { ThreadFileImage } from "./ThreadFileImage";
import type { ThreadFileState } from "./file-state";

export function FilePreview({
  viewer,
  name,
  actions,
  preview,
  transfer,
}: {
  viewer: ThreadFileState;
  name: string;
  actions: ReactNode;
  preview?: ReactNode;
  transfer: FileTransfer;
}) {
  const c = useColors();
  const type = useTypography();
  const file = viewer.file;

  return (
    <>
      <View style={{ paddingHorizontal: 16, paddingBottom: 8, gap: 8 }}>
        {actions}
        {(preview || viewer.editable) && <TransferStatus transfer={transfer} />}
        {viewer.error ? (
          <Text accessibilityRole="alert" style={[styles.body, { color: c.danger }]}>
            {viewer.error}
          </Text>
        ) : null}
        {viewer.error && !viewer.dirty && (
          <Button title="Reload" size="sm" disabled={viewer.busy || viewer.loading} onPress={() => viewer.reload()} />
        )}
      </View>
      {viewer.loading ? (
        <ActivityIndicator accessibilityLabel="Opening the file" color={c.muted} />
      ) : preview ? (
        preview
      ) : viewer.editable ? (
        <TextInput
          multiline
          value={viewer.draft}
          onChangeText={viewer.setDraft}
          editable={!viewer.busy && !viewer.readOnly}
          accessibilityLabel={`Edit ${name}`}
          autoCapitalize="none"
          autoCorrect={false}
          style={[type.mono, { flex: 1, padding: 16, color: c.text, textAlignVertical: "top" }]}
        />
      ) : (
        <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
          {file ? (
            !file.truncated && /^image\/(png|jpeg|gif|webp|avif)$/.test(file.mimeType) ? (
              <ThreadFileImage key={file.sha256} file={file} name={name} transfer={transfer} />
            ) : (
              <FileDownload name={name} mime={file.mimeType} size={file.size} transfer={transfer} />
            )
          ) : !viewer.error && viewer.lookup ? (
            <FileLookup file={viewer.lookup} name={name} onSelect={viewer.reload} />
          ) : null}
          <TransferStatus transfer={transfer} />
        </ScrollView>
      )}
    </>
  );
}
