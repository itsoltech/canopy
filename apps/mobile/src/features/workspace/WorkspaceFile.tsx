import { useEffect, useState, useSyncExternalStore } from "react";
import { Keyboard, View } from "react-native";
import { modelFormat } from "@canopy/domain/thread-files";
import { FileModel } from "../models3d/FileModel";
import { FileTimelineAction } from "../creative/TimelineActions";
import { observeWorkspaceFile } from "@canopy/domain/workspace-changes";
import { Button } from "../../ui/Button";
import { Segmented } from "../../ui/Segmented";
import type { Workspace, WorkspaceTab } from "@canopy/domain/workspace";
import type { WorkspaceFile as FileDocument } from "@canopy/domain/workspace-file";
import { fileName } from "@canopy/domain/file-references";
import { useContentPadding } from "../../ui/ScreenFrame";
import { useFileTransfer } from "../files/useFileTransfer";
import { FileActions } from "../files/FileActions";
import { FileConfirmation, type FileConfirmationKind } from "../files/FileConfirmation";
import { FilePreview } from "../files/FilePreview";
import { FileLookup } from "../files/FileLookup";
import { workspaceFileState } from "./file-state";
import { WorkspaceReader } from "./WorkspaceReader";
import { WorkspaceText } from "./WorkspaceText";
import { isMarkdownFile, WorkspaceMarkdown } from "./WorkspaceMarkdown";
import { useAppActive } from "../../ui/active";
import { WorkspaceConflict } from "./WorkspaceConflict";
import { useOverview } from "../../state/overview";
import { useOverviewThread } from "../../state/overview-threads";

interface WorkspaceFileProps {
  view: Workspace;
  tab: WorkspaceTab;
  removed?: boolean;
}

type FileMode = "edit" | "source" | "rendered";

const FILE_MODES: readonly { value: FileMode; label: string }[] = [
  { value: "edit", label: "Edit" },
  { value: "source", label: "Source" },
  { value: "rendered", label: "Rendered" },
];

function useFileAvailability(document: FileDocument, removed: boolean) {
  const overview = useOverview();
  const thread = useOverviewThread(document.target.threadId);
  const worker = overview.workers.find((item) => item.id === thread?.workerId);
  useEffect(() => {
    document.availability(
      removed || thread?.worktree?.removedAt
        ? "This worktree was removed. Continue in a new worktree to edit files."
        : worker?.nodeId
          ? "Files on another computer are read only."
          : worker?.online === false
            ? "This computer is offline. Reconnect it to edit files."
            : "",
    );
  }, [document, worker?.nodeId, worker?.online, thread?.worktree?.removedAt, removed]);
}

function useFileModel(document: FileDocument, name: string) {
  const position = document.positionRevision;
  const [modelAt, setModelAt] = useState(!document.dirty && !document.position ? 0 : undefined);

  if (!document.file || !modelFormat(name)) return { displaying: false };
  const displaying = document.file.binary || modelAt === position;

  const toggle = document.file.binary ? null : (
    <Button
      size="sm"
      title={displaying ? "View source" : "Preview 3D"}
      onPress={() => {
        Keyboard.dismiss();
        setModelAt(displaying ? undefined : position);
      }}
    />
  );

  return { displaying, toggle };
}

export function WorkspaceFile({ view, tab, removed = false }: WorkspaceFileProps) {
  useSyncExternalStore(view.store.subscribe, view.store.getVersion);
  const document = tab.document;
  useFileAvailability(document, removed);
  const active = useAppActive();
  const padding = useContentPadding(0);
  const [confirmation, setConfirmation] = useState<FileConfirmationKind>();
  const [mode, setMode] = useState<FileMode>("edit");
  const watchPath = document.file?.relativePath;
  useEffect(
    () => (active && watchPath ? observeWorkspaceFile(view.store, document) : undefined),
    [view.store, document, watchPath, active],
  );

  useEffect(() => {
    if (!active) return;

    if (!document.file) void document.load();

    return () => document.cancel();
  }, [document, active]);

  const viewer = workspaceFileState(view, tab, setConfirmation);
  const transfer = useFileTransfer(document.file, document.target);
  const name = fileName(document.path);
  const { displaying, toggle } = useFileModel(document, name);
  const markdown = isMarkdownFile(name);
  const rendered = viewer.editable && markdown && mode === "rendered";

  if (!document.editable && !markdown && mode !== "edit") setMode("edit");

  function changeMode(next: FileMode) {
    if (next !== "edit") Keyboard.dismiss();
    setMode(next);
  }

  const actions = (
    <>
      <FileActions
        viewer={viewer}
        path={document.path}
        changedOnDisk={document.changedOnDisk}
        transferring={transfer.busy}
        onDownload={transfer.download}
        onConfirm={setConfirmation}
        onKeep={tab.preview ? () => view.keep(tab.id) : undefined}
      />
      {toggle}
      {!removed && document.target.threadId === view.threadId && <FileTimelineAction document={document} />}
      {!displaying && markdown && viewer.editable ? (
        <Segmented wrap options={FILE_MODES} value={mode} onChange={changeMode} />
      ) : !displaying && document.editable ? (
        <Button
          size="sm"
          title={mode === "source" ? "Keep editing" : "Preview changes"}
          disabled={document.busy}
          onPress={() => changeMode(mode === "source" ? "edit" : "source")}
        />
      ) : null}
    </>
  );

  const textView = !displaying && document.file && !document.file.binary && !viewer.editable;

  const preview =
    displaying && document.file ? (
      <FileModel document={document} file={document.file} />
    ) : rendered ? (
      <WorkspaceMarkdown text={viewer.draft} document={document} />
    ) : mode === "source" && (document.editable || (markdown && viewer.editable)) ? (
      <WorkspaceText document={document} draft={viewer.draft} />
    ) : undefined;

  return (
    <View style={{ flex: 1, ...padding }}>
      <WorkspaceConflict
        document={document}
        onDiscard={() => {
          if (document.dirty) setConfirmation("discard");
          else {
            document.discard();
            void document.load();
          }
        }}
      >
        {textView ? (
          <WorkspaceReader transfer={transfer} tab={tab} name={name} actions={actions} />
        ) : !document.file && document.lookup && !document.loading ? (
          <FileLookup file={document.lookup} name={name} onSelect={(path) => void document.load(path)} />
        ) : (
          <FilePreview transfer={transfer} viewer={viewer} name={name} actions={actions} preview={preview} />
        )}
      </WorkspaceConflict>
      <FileConfirmation
        kind={confirmation}
        name={name}
        computer={document.lookup?.computer || "the thread’s computer"}
        onCancel={() => setConfirmation(undefined)}
        onConfirm={() => {
          if (confirmation === "delete")
            void document.remove().then((removed) => {
              if (removed) {
                setConfirmation(undefined);
                view.close(tab.id);
              }
            });
          else {
            const reload = document.changedOnDisk;
            document.discard();

            if (reload) void document.load();
            setConfirmation(undefined);
          }
        }}
      />
    </View>
  );
}
