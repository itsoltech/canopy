import { useMemo, useState, type ReactNode } from "react";
import { SectionList, Text, View } from "react-native";
import type { GitRef, GitRefs, ui } from "@canopy/contracts";
import { headLabel, shortWorktreePath } from "@canopy/domain/git-heads";
import { PickerRow } from "../../ui/Picker";
import { PickerPopover, type PickerAnchor } from "../../ui/PickerPopover";
import { SearchField } from "../../ui/SearchField";
import { styles, useColors } from "../../ui/theme";

type Entry = GitRef | ui.ThreadWorktree;

type Branches =
  | { kind: "base"; refs: GitRefs; value: string; onSelect: (name: string) => void }
  | { kind: "switch"; refs: GitRef[]; value?: string; onSelect: (branch: GitRef) => void };

type Choices =
  | Branches
  | {
      kind: "worktrees";
      trees: ui.ThreadWorktree[];
      value: string;
      onSelect: (tree: ui.ThreadWorktree) => void;
    };

interface Group {
  title: string;
  data: Entry[];
}

/** Keep the worker's order within each group, promoting the default and current base branches. */
function branchGroups(refs: GitRef[], base?: GitRefs): Group[] {
  const priority = (ref: GitRef) => (ref.name === base?.defaultBranch ? 0 : ref.name === base?.currentBranch ? 1 : 2);
  const sorted = base ? [...refs].sort((a, b) => priority(a) - priority(b)) : refs;

  return [
    { title: "Local branches", data: sorted.filter((ref) => !ref.remote) },
    { title: "Remote branches", data: sorted.filter((ref) => ref.remote) },
  ];
}

function useGroups(choices: Choices | undefined, needle: string) {
  const base = choices?.kind === "base" ? choices.refs : undefined;
  const refs = choices?.kind === "switch" ? choices.refs : base?.refs;
  const trees = choices?.kind === "worktrees" ? choices.trees : undefined;

  const groups = useMemo<Group[]>(() => {
    if (refs) return branchGroups(refs, base);

    if (!trees) return [];

    return [
      { title: "Managed by Canopy", data: trees.filter((tree) => !tree.external) },
      { title: "Created outside Canopy", data: trees.filter((tree) => tree.external) },
    ];
  }, [refs, base, trees]);

  return useMemo(
    () =>
      groups.flatMap(({ title, data }) => {
        const matches = needle
          ? data.filter((item) => {
              const label = "path" in item ? `${headLabel(item)} ${item.path}` : item.name;

              return label.toLowerCase().includes(needle);
            })
          : data;

        return matches.length ? [{ key: title, title, data: matches }] : [];
      }),
    [groups, needle],
  );
}

/** One scroll owner, including the workspace controls, even in the space above a landscape keyboard. */
export function GitPickerList({
  choices,
  disabled = false,
  header,
  footer,
  workspaceKey,
}: {
  choices?: Choices;
  disabled?: boolean;
  header?: ReactNode;
  footer?: ReactNode;
  workspaceKey?: string;
}) {
  const c = useColors();
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState({ workspaceKey, kind: choices?.kind });

  // Reset the search without remounting the header that hosts a closing worker or project picker.
  if (scope.workspaceKey !== workspaceKey || scope.kind !== choices?.kind) {
    setScope({ workspaceKey, kind: choices?.kind });
    setQuery("");
  }

  const needle = query.trim().toLowerCase();
  const sections = useGroups(choices, needle);

  const search =
    choices?.kind === "worktrees"
      ? choices.trees.length > 6 && "Search worktrees"
      : choices && (choices.kind === "switch" || choices.refs.refs.length > 6) && "Search branches";

  const empty = needle
    ? `Nothing matches “${query.trim()}”.`
    : choices?.kind === "worktrees"
      ? "No existing worktrees."
      : "No branches found.";

  return (
    <SectionList
      style={{ flex: 1 }}
      keyboardShouldPersistTaps="always"
      keyboardDismissMode="none"
      bounces={false}
      stickySectionHeadersEnabled={false}
      initialNumToRender={12}
      maxToRenderPerBatch={12}
      windowSize={5}
      sections={sections}
      keyExtractor={(item) => ("path" in item ? item.id : item.name)}
      ListHeaderComponent={
        <View>
          {header}
          {search && (
            <SearchField
              label={search}
              style={{ marginHorizontal: 8, marginBottom: 4 }}
              value={query}
              onChange={setQuery}
            />
          )}
        </View>
      }
      renderSectionHeader={({ section }) => (
        <Text
          accessibilityRole="header"
          style={[styles.overlayHeading, { color: c.muted, paddingHorizontal: 14, paddingVertical: 6 }]}
        >
          {section.title}
        </Text>
      )}
      renderItem={({ item }) =>
        !choices ? null : (
          <View style={{ paddingHorizontal: 8 }}>
            {"path" in item
              ? choices.kind === "worktrees" && (
                  <WorktreeRow
                    tree={item}
                    disabled={disabled}
                    selected={choices.value === item.id}
                    onSelect={() => {
                      choices.onSelect(item);
                      setQuery("");
                    }}
                  />
                )
              : choices.kind !== "worktrees" && <BranchRow branch={item} choices={choices} disabled={disabled} />}
          </View>
        )
      }
      ListEmptyComponent={
        choices ? <Text style={[styles.overlayMeta, { color: c.muted, padding: 12 }]}>{empty}</Text> : undefined
      }
      ListFooterComponent={footer ? <View style={{ paddingHorizontal: 8 }}>{footer}</View> : undefined}
    />
  );
}

function BranchRow({ branch, choices, disabled }: { branch: GitRef; choices: Branches; disabled: boolean }) {
  const base = choices.kind === "base" ? choices.refs : undefined;
  const selected = choices.value === branch.name && (choices.kind === "base" || !branch.remote);

  return (
    <PickerRow
      option={{
        value: branch.name,
        label: branch.name,
        icon: "git-fork",
        disabled: disabled || (choices.kind === "switch" && selected),
        badge:
          branch.name === base?.defaultBranch
            ? "Default"
            : !branch.remote && branch.name === base?.currentBranch
              ? "Current"
              : undefined,
      }}
      selected={selected}
      checkable={choices.value === undefined ? false : "radio"}
      onPress={() => (choices.kind === "base" ? choices.onSelect(branch.name) : choices.onSelect(branch))}
    />
  );
}

function WorktreeRow({
  tree,
  disabled,
  selected,
  onSelect,
}: {
  tree: ui.ThreadWorktree;
  disabled: boolean;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <PickerRow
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
      selected={selected}
      checkable="radio"
      onPress={onSelect}
    />
  );
}

export function BranchPicker({
  anchor,
  visible,
  onClose,
  onDismiss,
  choices,
  disabled,
  note,
}: {
  anchor: PickerAnchor;
  visible: boolean;
  onClose: () => void;
  onDismiss?: () => void;
  choices: Branches;
  disabled?: boolean;
  note?: string;
}) {
  const c = useColors();

  return (
    <PickerPopover
      list
      anchor={anchor}
      title={choices.kind === "base" ? "Base branch" : "Switch branch"}
      visible={visible}
      onClose={onClose}
      onDismiss={onDismiss}
      width={376}
    >
      <GitPickerList
        choices={choices}
        disabled={disabled}
        footer={note && <Text style={[styles.overlayMeta, { color: c.muted, padding: 12 }]}>{note}</Text>}
      />
    </PickerPopover>
  );
}
