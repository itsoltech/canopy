import { useEffect, useRef, useState } from "react";
import type { GitRef, GitRefs } from "@canopy/contracts";
import { PickerSheet } from "../../ui/Picker";
import { ComposerPill } from "../threads/ComposerBox";
import type { WorkspaceDraft } from "./useWorkspaceDraft";

const refKey = (ref: GitRef) => `${ref.remote ? "remote" : "local"}:${ref.name}`;

export function WorkspaceBranchPill({ draft }: { draft: WorkspaceDraft }) {
  const { branch, canSwitch, branchSwitch } = draft;
  const [refs, setRefs] = useState<GitRefs>();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const request = useRef<AbortController | null>(null);
  const selected = useRef<GitRef | undefined>(undefined);

  useEffect(() => () => request.current?.abort(), []);

  async function choose() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    const result = await branchSwitch.list(controller.signal);

    if (controller.signal.aborted) return;
    request.current = null;
    setLoading(false);

    if (result) {
      setRefs(result);
      setOpen(true);
    }
  }

  const label = branch || "Unknown branch";
  const current = refs?.currentBranch ? `local:${refs.currentBranch}` : undefined;

  return (
    <>
      <ComposerPill
        icon="git-fork"
        title={branchSwitch.busy ? "Switching branch…" : loading ? "Loading branches…" : label}
        accessibilityLabel={branchSwitch.busy || loading ? undefined : `Switch branch, ${label}`}
        expanded={open}
        disabled={!canSwitch || branchSwitch.busy || loading}
        onPress={() => void choose()}
      />
      <PickerSheet
        title="Switch branch"
        visible={open}
        onClose={() => setOpen(false)}
        onDismiss={() => {
          const ref = selected.current;
          selected.current = undefined;

          if (ref) void branchSwitch.change(ref);
        }}
        search="Search branches"
        value={current}
        onSelect={(value) => {
          selected.current = refs?.refs.find((ref) => refKey(ref) === value);
        }}
        sections={[false, true].map((remote) => ({
          title: remote ? "Remote branches" : "Local branches",
          options: (refs?.refs ?? [])
            .filter((ref) => ref.remote === remote)
            .map((ref) => ({
              value: refKey(ref),
              label: ref.name,
              icon: "git-fork",
              disabled: refKey(ref) === current,
              wrapLabel: true,
            })),
        }))}
      />
    </>
  );
}
