import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import type { GitRefs, ui } from "@canopy/contracts";
import { headLabel, shortWorktreePath } from "@canopy/domain/git-heads";
import { Notice, Sheet } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { PickerRow } from "../../ui/Picker";
import { ProjectMark } from "../../ui/ProjectMark";
import { SearchField } from "../../ui/SearchField";
import { Segmented } from "../../ui/Segmented";
import { styles, useColors, useTypography } from "../../ui/theme";
import { ThreadPanelSection } from "../threads/ThreadPanelSection";
import { FailureDetails } from "./FailureDetails";
import { CheckoutBranchSection } from "./WorkspaceBranchPill";
import { baseBranchSections } from "./WorkspacePickers";
import type { WorkspaceChoice, WorkspaceDraft } from "./useWorkspaceDraft";

type ModeTab = "checkout" | "new" | "existing";

interface BranchAction {
  branchLoading: boolean;
  onOpenBranches: () => void;
}

export function NewThreadWorkspaceSheet({
  visible,
  onClose,
  project,
  worker,
  workerOnline,
  draft,
  onOpenProject,
  onOpenWorker,
  branchLoading,
  onOpenBranches,
}: {
  visible: boolean;
  onClose: () => void;
  project: ui.Project | undefined;
  worker: ui.Worker | undefined;
  workerOnline: boolean;
  draft: WorkspaceDraft;
  onOpenProject: () => void;
  onOpenWorker: () => void;
} & BranchAction) {
  const busy = draft.branchSwitch.busy;
  const feedback = draft.branchSwitch.feedback;

  return (
    <Sheet title="Workspace and branch" visible={visible} onClose={onClose} snap compact>
      {visible && (
        <>
          <WorkspaceTargetRows
            project={project}
            worker={worker}
            workerOnline={workerOnline}
            busy={busy}
            onOpenProject={onOpenProject}
            onOpenWorker={onOpenWorker}
          />
          {feedback && (
            <View>
              <Notice error={feedback.error}>{feedback.message}</Notice>
              {feedback.detail ? <FailureDetails detail={feedback.detail} /> : null}
            </View>
          )}
          <WorkspaceGitBody key={draft.workspaceKey} {...{ draft, onClose, branchLoading, onOpenBranches }} />
        </>
      )}
    </Sheet>
  );
}

function WorkspaceGitBody({
  draft,
  onClose,
  branchLoading,
  onOpenBranches,
}: {
  draft: WorkspaceDraft;
  onClose: () => void;
} & BranchAction) {
  const c = useColors();
  const type = useTypography();
  const [query, setQuery] = useState("");
  const [browseWorktrees, setBrowseWorktrees] = useState(false);
  const readonly = draft.branchSwitch.busy || !draft.canPick;
  const hasWorktrees = draft.worktrees.length > 0;
  const activeTab = browseWorktrees && hasWorktrees ? "existing" : draft.choice.kind;
  const checkout = <CheckoutBranchSection draft={draft} loading={branchLoading} onOpen={onOpenBranches} />;

  function selectTab(next: ModeTab) {
    if (readonly || next === activeTab) return;
    setQuery("");
    setBrowseWorktrees(next === "existing");

    if (next !== "existing") draft.choose({ kind: next });
  }

  if (draft.available)
    return (
      <View style={{ paddingHorizontal: 8, paddingTop: 8, gap: 8 }}>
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
        {activeTab === "new" ? (
          <BaseBranchSection
            refs={draft.gitRefs}
            value={draft.baseRef}
            query={query}
            onQueryChange={setQuery}
            disabled={readonly}
            onSelect={(ref) => {
              draft.chooseBase(ref);
              onClose();
            }}
          />
        ) : activeTab === "existing" ? (
          <ExistingWorktreesSection
            draft={draft}
            query={query}
            onQueryChange={setQuery}
            disabled={readonly}
            onSelect={(choice) => {
              draft.choose(choice);
              setQuery("");
            }}
            checkout={draft.choice.kind === "existing" ? checkout : undefined}
          />
        ) : (
          checkout
        )}
      </View>
    );

  if (draft.loading) return <Notice>Loading branches…</Notice>;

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

function WorkspaceTargetRows({
  project,
  worker,
  workerOnline,
  busy,
  onOpenProject,
  onOpenWorker,
}: {
  project: ui.Project | undefined;
  worker: ui.Worker | undefined;
  workerOnline: boolean;
  busy: boolean;
  onOpenProject: () => void;
  onOpenWorker: () => void;
}) {
  const c = useColors();
  const type = useTypography();

  return (
    <ThreadPanelSection>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={project ? `Choose project, ${project.name}` : "Choose a project"}
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={onOpenProject}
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
          worker ? `Choose worker, ${worker.name}, ${workerOnline ? "online" : "offline"}` : "Choose a worker"
        }
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={onOpenWorker}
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
          {worker?.name ?? "Choose a worker"}
        </Text>
        <Text style={[type.meta, { color: workerOnline ? c.muted : c.warning }]}>
          {worker ? (workerOnline ? "Online" : "Offline") : ""}
        </Text>
        <Icon name="chevron-up-down" size={14} color={c.faint} />
      </Pressable>
    </ThreadPanelSection>
  );
}

function BaseBranchSection({
  refs,
  value,
  query,
  onQueryChange,
  onSelect,
  disabled,
}: {
  refs: GitRefs | undefined;
  value: string;
  query: string;
  onQueryChange: (next: string) => void;
  onSelect: (branch: string) => void;
  disabled: boolean;
}) {
  const c = useColors();
  const needle = query.trim().toLowerCase();

  const groups = baseBranchSections(refs).flatMap(({ title, options }) => {
    const matches = needle ? options.filter((option) => option.label.toLowerCase().includes(needle)) : options;

    return matches.length ? [{ title, options: matches }] : [];
  });

  return (
    <View style={{ gap: 4 }}>
      {(refs?.refs.length ?? 0) > 6 && (
        <SearchField label="Search branches" placeholder="Search branches" value={query} onChange={onQueryChange} />
      )}
      {groups.map(({ title, options }) => (
        <View key={title} accessibilityRole="list">
          <Text accessibilityRole="header" style={[styles.overlayHeading, { color: c.muted, padding: 6 }]}>
            {title}
          </Text>
          {options.map((option) => (
            <PickerRow
              key={option.value}
              option={{ ...option, disabled }}
              selected={value === option.value}
              checkable="radio"
              onPress={() => onSelect(option.value)}
            />
          ))}
        </View>
      ))}
      {!groups.length && (
        <Text style={[styles.overlayMeta, { color: c.muted, padding: 12 }]}>
          {needle ? `Nothing matches “${query.trim()}”.` : "No branches found."}
        </Text>
      )}
    </View>
  );
}

function ExistingWorktreesSection({
  draft,
  query,
  onQueryChange,
  onSelect,
  disabled,
  checkout,
}: {
  draft: WorkspaceDraft;
  query: string;
  onQueryChange: (next: string) => void;
  onSelect: (choice: WorkspaceChoice) => void;
  disabled: boolean;
  checkout: ReactNode;
}) {
  const c = useColors();
  const needle = query.trim().toLowerCase();
  const selectedId = draft.choice.kind === "existing" ? draft.choice.worktree.id : "";

  const groups = [false, true].flatMap((external) => {
    const items = draft.worktrees.filter(
      (tree) =>
        tree.external === external && (!needle || `${headLabel(tree)} ${tree.path}`.toLowerCase().includes(needle)),
    );

    return items.length > 0 ? [{ title: external ? "Created outside Canopy" : "Managed by Canopy", items }] : [];
  });

  return (
    <View style={{ gap: 6 }}>
      {draft.worktrees.length > 6 && (
        <SearchField label="Search worktrees" placeholder="Search worktrees" value={query} onChange={onQueryChange} />
      )}
      {groups.map((group) => (
        <View key={group.title} accessibilityRole="list">
          <Text accessibilityRole="header" style={[styles.overlayHeading, { color: c.muted, padding: 6 }]}>
            {group.title}
          </Text>
          {group.items.map((tree) => (
            <PickerRow
              key={tree.id}
              option={{
                value: tree.id,
                label: headLabel(tree),
                description: shortWorktreePath(tree.path),
                accessibilityLabel: `${headLabel(tree)}, ${tree.path}`,
                icon: "git-fork",
                badge: tree.locked
                  ? "Locked"
                  : tree.prunable
                    ? "Prunable"
                    : tree.missing
                      ? "Missing"
                      : tree.unavailableReason
                        ? "Unavailable"
                        : undefined,
                disabled: disabled || Boolean(tree.unavailableReason || tree.removedAt),
              }}
              selected={selectedId === tree.id}
              checkable="radio"
              onPress={() => onSelect({ kind: "existing", worktree: tree })}
            />
          ))}
        </View>
      ))}
      {!groups.length && (
        <Text style={[styles.overlayMeta, { color: c.muted, padding: 12 }]}>
          {needle ? `Nothing matches “${query.trim()}”.` : "No existing worktrees."}
        </Text>
      )}
      {checkout}
    </View>
  );
}
