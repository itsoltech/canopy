import type { GitRef, GitRefs } from "@canopy/contracts";
import { PickerSheet } from "../../ui/Picker";

/** Local and remote branch choices with the default and current branch first in their group. */
export function baseBranchSections(refs: GitRefs | undefined) {
  const priority = (ref: GitRef) => (ref.name === refs?.defaultBranch ? 0 : ref.name === refs?.currentBranch ? 1 : 2);
  const sorted = [...(refs?.refs ?? [])].sort((a, b) => priority(a) - priority(b));

  return [false, true].map((remote) => ({
    title: remote ? "Remote branches" : "Local branches",
    options: sorted
      .filter((ref) => ref.remote === remote)
      .map((ref) => ({
        value: ref.name,
        label: ref.name,
        icon: "git-fork" as const,
        badge:
          ref.name === refs?.defaultBranch
            ? "Default"
            : !ref.remote && ref.name === refs?.currentBranch
              ? "Current"
              : undefined,
      })),
  }));
}

/** The base of a new worktree: local branches first (default, current), then remote ones. */
export function RefPickerSheet({
  visible,
  onClose,
  refs,
  value,
  onSelect,
}: {
  visible: boolean;
  onClose: () => void;
  refs?: GitRefs;
  value: string;
  onSelect: (value: string) => void;
}) {
  return (
    <PickerSheet
      title="Base branch"
      visible={visible}
      onClose={onClose}
      search={(refs?.refs.length ?? 0) > 6 ? "Search branches" : undefined}
      value={value}
      onSelect={onSelect}
      sections={visible ? baseBranchSections(refs) : []}
    />
  );
}
