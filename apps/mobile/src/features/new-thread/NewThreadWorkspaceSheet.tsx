import { PickerAnchorContext, PickerPopover, usePickerAnchor, type PickerAnchor } from "../../ui/PickerPopover";
import { WorkerPickerSheet } from "./WorkerPickerSheet";
import { WorkerPoolSheet } from "../worker-pools/WorkerPoolSheet";
import { isPoolProject } from "../worker-pools/pools";
import { ProjectPicker } from "./NewThreadPickers";
import type { useNewThread } from "./useNewThread";
import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { Notice } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { ProjectMark } from "../../ui/ProjectMark";
import { Skeleton } from "../../ui/Skeleton";
import { Segmented } from "../../ui/Segmented";
import { styles, useColors, useTypography } from "../../ui/theme";
import { ThreadPanelSection } from "../threads/ThreadPanelSection";
import { FailureDetails } from "./FailureDetails";
import { CheckoutBranchSection } from "./WorkspaceBranchPill";
import { GitPickerList } from "./WorkspacePickers";
import type { WorkspaceDraft } from "./useWorkspaceDraft";

type ModeTab = "checkout" | "new" | "existing";

type State = ReturnType<typeof useNewThread>;

export function NewThreadWorkspaceSheet({
  anchor,
  state,
  visible,
  onClose,
}: {
  anchor: PickerAnchor;
  state: State;
  visible: boolean;
  onClose: () => void;
}) {
  const draft = state.workspaceDraft;
  const feedback = draft.branchSwitch.feedback;
  const [poolProject, setPoolProject] = useState<string>();

  return (
    <>
      <PickerPopover
        list
        title="Workspace and branch"
        anchor={anchor}
        visible={visible}
        onClose={onClose}
        footer={
          draft.available && draft.choice.kind === "existing" ? (
            <View style={{ paddingHorizontal: 16 }}>
              <CheckoutBranchSection key={draft.choice.worktree.id} draft={draft} onSwitch={onClose} />
            </View>
          ) : undefined
        }
      >
        <WorkspaceGitBody draft={draft} onClose={onClose}>
          <WorkspaceTargetRows
            state={state}
            onPools={() => {
              setPoolProject(state.project?.id);
              onClose();
            }}
          />
          {feedback && (
            <View>
              <Notice error={feedback.error}>{feedback.message}</Notice>
              {feedback.detail ? <FailureDetails detail={feedback.detail} /> : null}
            </View>
          )}
        </WorkspaceGitBody>
      </PickerPopover>
      {state.project && isPoolProject(state.project) && (
        <WorkerPoolSheet
          visible={poolProject === state.project.id}
          project={state.project}
          preferred={state.workspace?.id}
          onClose={() => setPoolProject(undefined)}
          onUse={(workspace) => {
            state.pickWorkspace(workspace.id);
            draft.chooseCheckout(workspace);
            setPoolProject(undefined);
          }}
        />
      )}
    </>
  );
}

function WorkspaceGitBody({
  draft,
  onClose,
  children,
}: {
  draft: WorkspaceDraft;
  onClose: () => void;
  children: ReactNode;
}) {
  const [browsing, setBrowsing] = useState<string>();
  const readonly = draft.branchSwitch.busy || !draft.canPick;
  const hasWorktrees = draft.worktrees.length > 0;
  const activeTab = browsing === draft.workspaceKey && hasWorktrees ? "existing" : draft.choice.kind;

  if (browsing !== undefined && browsing !== draft.workspaceKey) setBrowsing(undefined);

  function selectTab(next: ModeTab) {
    if (readonly || next === activeTab) return;
    setBrowsing(next === "existing" ? draft.workspaceKey : undefined);

    if (next !== "existing") draft.choose({ kind: next });
  }

  return (
    <GitPickerList
      workspaceKey={draft.workspaceKey}
      disabled={readonly}
      header={
        <>
          {children}
          {draft.available ? (
            <View style={{ padding: 8, gap: 8 }}>
              <Segmented<ModeTab>
                compact
                wrap
                value={activeTab}
                onChange={selectTab}
                options={[
                  { value: "checkout", label: "Current checkout", disabled: readonly },
                  { value: "new", label: "New worktree", disabled: readonly },
                  ...(hasWorktrees || activeTab === "existing"
                    ? [{ value: "existing" as const, label: "Worktrees", disabled: readonly }]
                    : []),
                ]}
              />
              {activeTab === "checkout" && (
                <CheckoutBranchSection key={draft.workspaceKey} draft={draft} onSwitch={onClose} />
              )}
            </View>
          ) : (
            <WorkspaceBranchStatus draft={draft} />
          )}
        </>
      }
      choices={
        !draft.available
          ? undefined
          : activeTab === "new" && draft.gitRefs
            ? {
                kind: "base",
                refs: draft.gitRefs,
                value: draft.baseRef,
                onSelect: (ref) => {
                  draft.chooseBase(ref);
                  onClose();
                },
              }
            : activeTab === "existing"
              ? {
                  kind: "worktrees",
                  trees: draft.worktrees,
                  value: draft.choice.kind === "existing" ? draft.choice.worktree.id : "",
                  onSelect: (tree) => draft.choose({ kind: "existing", worktree: tree }),
                }
              : undefined
      }
    />
  );
}

function WorkspaceBranchStatus({ draft }: { draft: WorkspaceDraft }) {
  const c = useColors();
  const type = useTypography();

  if (draft.loading)
    return (
      <View
        accessible
        accessibilityLabel="Loading branches…"
        accessibilityState={{ busy: true }}
        style={{ padding: 8, gap: 8 }}
      >
        <Skeleton style={{ height: 34 }} />
        <Skeleton style={{ height: 40 }} />
        <Skeleton style={{ height: 14, width: "38%", marginVertical: 8 }} />
        {[70, 55, 80, 65, 50, 75].map((width) => (
          <View key={width} style={{ height: 36, justifyContent: "center", paddingHorizontal: 8 }}>
            <Skeleton style={{ height: 16, width: `${width}%` }} />
          </View>
        ))}
      </View>
    );

  if (!draft.branch) return null;

  return (
    <ThreadPanelSection title="Branch">
      <View style={[styles.row, { minHeight: 44, paddingHorizontal: 4 }]}>
        <Icon name="git-fork" />
        <Text numberOfLines={1} style={[type.mono, { flex: 1, color: c.text }]}>
          {draft.branch}
        </Text>
      </View>
    </ThreadPanelSection>
  );
}

function WorkspaceTargetRows({ state, onPools }: { state: State; onPools: () => void }) {
  const { project, worker, workspace, workers } = state;
  const workerOnline = state.workerPresence.online;
  const busy = state.workspaceDraft.branchSwitch.busy || state.busy || Boolean(state.message.persistent?.locked);
  const [picker, setPicker] = useState<"project" | "worker">();
  const projectAnchor = usePickerAnchor();
  const workerAnchor = usePickerAnchor();
  const c = useColors();
  const type = useTypography();

  return (
    <ThreadPanelSection>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={project ? `Choose project, ${project.name}` : "Choose a project"}
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        ref={projectAnchor}
        onPress={() => setPicker("project")}
        style={({ pressed }) => [
          styles.row,
          {
            minHeight: 48,
            paddingHorizontal: 4,
            borderRadius: 8,
            backgroundColor: pressed ? c.pressed : "transparent",
          },
        ]}
      >
        {project ? <ProjectMark project={project} /> : <Icon name="folder-open" />}
        <Text numberOfLines={1} style={[type.chrome, { flex: 1, color: c.text }]}>
          {project?.name ?? "Choose a project"}
        </Text>
        {project && <Text style={[type.meta, { color: c.muted }]}>Project</Text>}
        <Icon name="chevron-right" size={14} color={c.faint} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          worker ? `Choose computer, ${worker.name}, ${workerOnline ? "online" : "offline"}` : "Choose a computer"
        }
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        ref={workerAnchor}
        onPress={() => setPicker("worker")}
        style={({ pressed }) => [
          styles.row,
          {
            minHeight: 48,
            paddingHorizontal: 4,
            borderRadius: 8,
            backgroundColor: pressed ? c.pressed : "transparent",
          },
        ]}
      >
        <Icon name="computer-desktop" color={workerOnline ? c.muted : c.warning} />
        <Text numberOfLines={1} style={[type.chrome, { flex: 1, color: c.text }]}>
          {worker?.name ?? "Choose a computer"}
        </Text>
        <Text style={[type.meta, { color: workerOnline ? c.muted : c.warning }]}>
          {worker ? (workerOnline ? "Online" : "Offline") : ""}
        </Text>
        <Icon name="chevron-up-down" size={14} color={c.faint} />
      </Pressable>
      <PickerAnchorContext value={projectAnchor}>
        <ProjectPicker state={state} visible={picker === "project"} onClose={() => setPicker(undefined)} />
      </PickerAnchorContext>
      <PickerAnchorContext value={workerAnchor}>
        <WorkerPickerSheet
          visible={picker === "worker"}
          onClose={() => setPicker(undefined)}
          project={project}
          workers={picker === "worker" ? workers : []}
          value={workspace?.id}
          onSelect={(id, prepared) => {
            state.pickWorkspace(id);

            if (prepared) state.workspaceDraft.chooseCheckout(prepared);
          }}
          onPools={() => {
            setPicker(undefined);
            onPools();
          }}
        />
      </PickerAnchorContext>
    </ThreadPanelSection>
  );
}
