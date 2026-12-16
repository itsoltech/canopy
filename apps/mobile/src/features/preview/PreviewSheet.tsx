import { lazy, Suspense, useState, type ReactNode } from "react";
import { Keyboard, TextInput, View, useWindowDimensions } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";
import { AgentTool, type AgentPreviewTarget, type ui } from "@canopy/contracts";
import { isPreviewReady } from "@canopy/domain/release/agent-tools";
import { canPreviewSharedDevice } from "@canopy/domain/agent-tool-settings";
import { useOverview } from "../../state/overview";
import { FullScreenViewer } from "../../ui/FullScreenViewer";
import { useBrowserPaused } from "./browser-lock";
import { PreviewLayout } from "./PreviewLayout";
import { BrowserControl, localBrowserId } from "./BrowserControl";
import { Button, IconButton } from "../../ui/Button";
import { useSession } from "../../state/session";
import { PreviewNotice, PreviewStage, PreviewStatus } from "./PreviewStage";
import type { PreviewEditorKind } from "./PreviewEditor";
import { PreviewToolbar } from "./PreviewToolbar";
import { useAgentPreview } from "./useAgentPreview";

const PreviewReport = lazy(() => import("./PreviewReport"));

interface PreviewProps {
  threadId: string;
  worker?: ui.Worker;
  projectId?: string | undefined;
  offline: boolean;
  onClose: () => void;
  onReport: (png: Uint8Array, text: string) => string | undefined;
}

export function PreviewSheet({ visible, ...props }: PreviewProps & { visible: boolean }) {
  return visible ? <PreviewBody {...props} /> : null;
}

function usePreviewSource(
  threadId: string,
  worker: ui.Worker | undefined,
  projectId: string | undefined,
  offline: boolean,
) {
  const { online } = useSession();
  const overview = useOverview();
  const [tool, setTool] = useState(AgentTool.BROWSER);
  const [requested, setRequested] = useState<AgentPreviewTarget>();
  const [pinned, setPinned] = useState<AgentPreviewTarget>();
  const target = pinned ?? requested;
  const item = worker?.agentTools.find((entry) => entry.tool?.tool === tool);

  const ready = isPreviewReady(item?.tool);

  const unavailable = offline || !online || !worker?.online;

  const shared =
    tool === AgentTool.DEVICE && projectId !== undefined && canPreviewSharedDevice(worker, overview, projectId);

  const compatible = !target?.deviceWorkerId || (!worker?.nodeId && item?.remoteDeviceSupported);

  const allowed =
    !unavailable && Boolean(compatible) && (shared || Boolean(item?.enabled && ready && !item.blockedReason));

  const preview = useAgentPreview({ threadId, tool, target: requested, pinned, enabled: allowed, shared });
  const live = allowed && ["ready", "frame"].includes(preview.state);
  const failed = ["error", "closed"].includes(preview.state);
  const targetId = preview.targetId || target?.id || "";
  const bound = preview.targets.find((entry) => entry.id === preview.targetId && entry.deviceLeaseId);

  if (live && tool === AgentTool.DEVICE && !target?.deviceLeaseId && bound) setPinned(bound);

  function setTarget(value: AgentPreviewTarget | undefined) {
    if (!value && !requested && pinned) preview.retry();
    setPinned(undefined);
    setRequested(value);
  }

  return { tool, setTool, target, setTarget, item, preview, live, failed, targetId, bound, allowed, unavailable };
}

function PreviewBody({ threadId, worker, projectId, offline, onClose, onReport }: PreviewProps) {
  const { width, height } = useWindowDimensions();
  const compact = height < 500 && width >= 600;
  const paused = useBrowserPaused(threadId);
  const [manual, setManual] = useState(paused);

  if (paused && !manual) setManual(true);
  const [controls, setControls] = useState(true);
  const [inspecting, setInspecting] = useState(false);

  const { tool, setTool, target, setTarget, item, preview, live, failed, targetId, bound, allowed, unavailable } =
    usePreviewSource(threadId, worker, projectId, offline || manual);

  const { editing, editorScope, setEditor, closeEditor } = usePreviewEditor(tool, targetId);

  const report = preview.report;

  function close() {
    if (report) preview.cancelReport();
    else onClose();
  }

  return (
    <FullScreenViewer
      title={manual ? "Browser control" : report ? "Report a bug" : "Preview"}
      closeLabel={report ? "Cancel report" : "Close preview"}
      supportedOrientations={["portrait", "landscape"]}
      onClose={close}
      onRequestClose={() => {
        if (Keyboard.isVisible() || KeyboardController.isVisible() || TextInput.State.currentlyFocusedInput()) {
          Keyboard.dismiss();
          void KeyboardController.dismiss();
        } else if (editing) closeEditor();
        else close();
      }}
      actions={
        !manual &&
        !report && (
          <PreviewHeaderActions
            status={
              <PreviewStatus
                unavailable={unavailable}
                allowed={allowed}
                failed={failed}
                live={live}
                frame={Boolean(preview.frame)}
                inspecting={inspecting}
              />
            }
            inspecting={inspecting}
            canInspect={Boolean(preview.frame)}
            controls={controls}
            onInspect={() => setInspecting((value) => !value)}
            onToggleControls={() => {
              closeEditor();
              setControls((value) => !value);
            }}
          />
        )
      }
    >
      {manual ? (
        <BrowserControl threadId={threadId} handoffId="manual" onClose={onClose} />
      ) : (
        <PreviewLayout>
          {report ? (
            <Suspense fallback={null}>
              <PreviewReport report={report} tool={tool} onCancel={close} onReport={onReport} onAdded={onClose} />
            </Suspense>
          ) : (
            <>
              {tool === AgentTool.BROWSER && !worker?.nodeId && localBrowserId(threadId) && (
                <Button
                  title="Take control"
                  size="sm"
                  style={{ alignSelf: "center", marginVertical: 8 }}
                  disabled={unavailable}
                  onPress={() => {
                    closeEditor();
                    setManual(true);
                  }}
                />
              )}
              <View style={{ flex: 1, minHeight: 0 }}>
                <PreviewStage
                  preview={preview}
                  unavailable={unavailable}
                  allowed={allowed}
                  failed={failed}
                  enabled={Boolean(item?.enabled)}
                  live={live}
                  inspecting={inspecting}
                  chooseDevice={target?.deviceLeaseId ? () => setTarget(undefined) : undefined}
                />
                <PreviewNotice text={preview.notice} />
              </View>
              <PreviewToolbar
                preview={preview}
                tool={tool}
                targetId={targetId}
                computer={bound || target?.deviceWorkerId ? undefined : worker?.name}
                live={live}
                compact={compact}
                visible={controls}
                editing={editing}
                editorScope={editorScope}
                onEdit={(kind) => setEditor({ kind, scope: editorScope })}
                onCloseEditor={closeEditor}
                onToolChange={(value) => {
                  if (value === tool) return;
                  setEditor(undefined);
                  setTool(value);
                  setTarget(undefined);
                }}
                onTargetChange={(value) => {
                  setEditor(undefined);
                  setTarget(value);
                }}
              />
            </>
          )}
        </PreviewLayout>
      )}
    </FullScreenViewer>
  );
}

function PreviewHeaderActions({
  status,
  inspecting,
  canInspect,
  controls,
  onInspect,
  onToggleControls,
}: {
  status: ReactNode;
  inspecting: boolean;
  canInspect: boolean;
  controls: boolean;
  onInspect: () => void;
  onToggleControls: () => void;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      {status}
      <IconButton
        icon={inspecting ? "hand-raised" : "magnifying-glass"}
        label={inspecting ? "Control app" : "Inspect preview"}
        variant={inspecting ? "secondary" : "ghost"}
        disabled={!canInspect && !inspecting}
        onPress={onInspect}
      />
      <IconButton
        icon={controls ? "arrows-pointing-out" : "arrows-pointing-in"}
        label={controls ? "Hide preview toolbar" : "Show preview toolbar"}
        onPress={onToggleControls}
      />
    </View>
  );
}

function usePreviewEditor(tool: AgentTool, targetId: string) {
  const [editor, setEditor] = useState<{ kind: PreviewEditorKind; scope: string }>();

  const [lastTarget, setLastTarget] = useState({ tool, id: targetId });
  const editorScope = `${tool}:${targetId || (lastTarget.tool === tool ? lastTarget.id : "")}`;
  const editing = editor?.scope === editorScope ? editor.kind : undefined;

  // A suspended connection empties the target temporarily. Keep the editor mounted for the same target.
  if (lastTarget.tool !== tool || (targetId && lastTarget.id !== targetId)) setLastTarget({ tool, id: targetId });

  function closeEditor() {
    setEditor(undefined);
    Keyboard.dismiss();
    void KeyboardController.dismiss();
  }

  return { editing, editorScope, setEditor, closeEditor };
}
