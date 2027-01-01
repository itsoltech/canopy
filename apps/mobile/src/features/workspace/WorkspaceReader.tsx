import { useState, type ReactNode } from "react";
import { Platform, Text, View } from "react-native";
import type { WorkspaceTab } from "@canopy/domain/workspace";
import { TransferStatus } from "../files/FileDownload";
import type { FileTransfer } from "../files/useFileTransfer";
import { Button } from "../../ui/Button";
import { styles, useColors } from "../../ui/theme";
import { useDevicePreferences } from "../settings/device-preferences";
import { GoToLine } from "./GoToLine";
import { WorkspaceText } from "./WorkspaceText";
import { isMarkdownFile, WorkspaceMarkdown } from "./WorkspaceMarkdown";

export function WorkspaceReader({
  tab,
  name,
  actions,
  transfer,
}: {
  transfer: FileTransfer;
  tab: WorkspaceTab;
  name: string;
  actions: ReactNode;
}) {
  const document = tab.document;
  const c = useColors();
  const preferences = useDevicePreferences();
  const [source, setSource] = useState(Boolean(document.position));
  const markdown = isMarkdownFile(name);
  const rendered = markdown && !source && preferences.values.attachmentMarkdown === "rendered";

  return (
    <>
      <View style={{ paddingHorizontal: 16, paddingBottom: 8, gap: 8 }}>
        {actions}
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <GoToLine document={document} onOpen={() => setSource(true)} />
          {markdown && (
            <Button
              size="sm"
              title={rendered ? "View source" : "Render Markdown"}
              onPress={() => {
                setSource(rendered);
                preferences.set("attachmentMarkdown", rendered ? "source" : "rendered");
              }}
            />
          )}
        </View>
        {document.file?.truncated && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <Text style={[styles.caption, { color: c.muted, flexGrow: 1 }]}>Showing the first 2{"\u00a0"}MB</Text>
            <Button
              title={transfer.preview ? (Platform.OS === "android" ? "Open with…" : "Preview full file") : "Download"}
              size="sm"
              reserveTouchTarget
              disabled={transfer.disabled}
              onPress={transfer.preview ?? transfer.download}
            />
          </View>
        )}
        {!document.editable && !document.file?.truncated && (
          <Text style={[styles.caption, { color: c.muted }]}>
            {document.readOnlyReason || "This file is read only."}
          </Text>
        )}
        <TransferStatus transfer={transfer} />
        {document.error ? (
          <Text accessibilityRole="alert" style={[styles.body, { color: c.danger }]}>
            {document.error}
          </Text>
        ) : null}
      </View>
      {rendered ? (
        <WorkspaceMarkdown text={document.text} document={document} />
      ) : (
        <WorkspaceText document={document} />
      )}
    </>
  );
}
