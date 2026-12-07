import { useLayoutEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { GitRef, GitRefs } from "@canopy/contracts";
import { Icon } from "../../ui/Icon";
import { PickerSheet } from "../../ui/Picker";
import { styles, useColors, useTypography } from "../../ui/theme";
import type { WorkspaceDraft } from "./useWorkspaceDraft";

const refKey = (ref: GitRef) => `${ref.remote ? "remote" : "local"}:${ref.name}`;

export function useCheckoutBranches(draft: WorkspaceDraft, showingWorkspace: boolean, open: () => void) {
  const { branchSwitch, choice, workspaceKey, canSwitch } = draft;
  const target = JSON.stringify([workspaceKey, choice.kind === "existing" ? choice.worktree.id : choice.kind]);
  const [result, setResult] = useState<{ target: string; refs: GitRefs }>();
  const [loading, setLoading] = useState(false);
  const request = useRef<AbortController | null>(null);
  const picked = useRef<{ target: string; ref: GitRef } | undefined>(undefined);

  useLayoutEffect(() => {
    setLoading(false);

    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [target, showingWorkspace, canSwitch]);

  async function load() {
    if (!showingWorkspace || !canSwitch || request.current || branchSwitch.busy) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    const refs = await branchSwitch.list(controller.signal);

    if (controller.signal.aborted) return;
    request.current = null;
    setLoading(false);

    if (!refs) return;
    setResult({ target, refs });
    open();
  }

  return {
    refs: result?.target === target ? result.refs : undefined,
    loading,
    canSwitch,
    load: () => void load(),
    select(ref: GitRef) {
      if (canSwitch && result?.target === target) picked.current = { target, ref };
    },
    apply() {
      const selection = picked.current;
      picked.current = undefined;
      setResult(undefined);

      if (!selection) return false;

      if (selection.target === target && canSwitch) void branchSwitch.change(selection.ref);

      return true;
    },
  };
}

export function CheckoutBranchSection({
  draft,
  loading,
  onOpen,
}: {
  draft: WorkspaceDraft;
  loading: boolean;
  onOpen: () => void;
}) {
  const c = useColors();
  const type = useTypography();
  const { branch, canSwitch, branchSwitch } = draft;
  const busy = branchSwitch.busy || loading;
  const disabled = !canSwitch || busy;
  const label = branch || "Unknown branch";
  const action = branchSwitch.busy ? "Switching branch…" : loading ? "Loading branches…" : "Switch branch";

  return (
    <View style={{ paddingTop: 4 }}>
      <Pressable
        accessibilityRole={canSwitch ? "button" : "text"}
        accessibilityLabel={canSwitch ? `${action}, ${label}` : label}
        accessibilityState={{ disabled, busy }}
        disabled={disabled}
        onPress={onOpen}
        style={({ pressed }) => [
          styles.row,
          {
            minHeight: 48,
            paddingHorizontal: 8,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: c.rule,
            backgroundColor: pressed ? c.pressed : c.well,
          },
        ]}
      >
        <Icon name="git-fork" />
        <Text numberOfLines={1} ellipsizeMode="middle" style={[type.mono, { flex: 1, color: c.text }]}>
          {label}
        </Text>
        {canSwitch && (
          <>
            <Text numberOfLines={1} style={[type.meta, { color: c.muted, maxWidth: "55%" }]}>
              {action}
            </Text>
            <Icon name="chevron-up-down" size={14} color={c.faint} />
          </>
        )}
      </Pressable>
    </View>
  );
}

export function CheckoutBranchPicker({
  branches,
  visible,
  onClose,
  onCancel,
}: {
  branches: ReturnType<typeof useCheckoutBranches>;
  visible: boolean;
  onClose: () => void;
  onCancel: () => void;
}) {
  const refs = visible ? branches.refs : undefined;
  const current = refs?.currentBranch ? `local:${refs.currentBranch}` : undefined;

  return (
    <PickerSheet
      title="Switch branch"
      visible={visible}
      onClose={onClose}
      onDismiss={() => {
        if (!branches.apply()) onCancel();
      }}
      search="Search branches"
      value={current}
      onSelect={(value) => {
        const ref = refs?.refs.find((candidate) => refKey(candidate) === value);

        if (ref) branches.select(ref);
      }}
      sections={[false, true].map((remote) => ({
        title: remote ? "Remote branches" : "Local branches",
        options: (refs?.refs ?? [])
          .filter((ref) => ref.remote === remote)
          .map((ref) => ({
            value: refKey(ref),
            label: ref.name,
            icon: "git-fork",
            disabled: !branches.canSwitch || refKey(ref) === current,
          })),
      }))}
    />
  );
}
