import { usePickerAnchor } from "../../ui/PickerPopover";
import { useLayoutEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { GitRef, GitRefs } from "@canopy/contracts";
import { Icon } from "../../ui/Icon";
import { BranchPicker } from "./WorkspacePickers";
import { styles, useColors, useTypography } from "../../ui/theme";
import type { WorkspaceDraft } from "./useWorkspaceDraft";

function useCheckoutBranches(draft: WorkspaceDraft, open: () => void) {
  const { branchSwitch, choice, workspaceKey, canSwitch } = draft;
  const target = JSON.stringify([workspaceKey, choice.kind === "existing" ? choice.worktree.id : choice.kind]);
  const [result, setResult] = useState<{ target: string; refs: GitRefs }>();
  const [loadingTarget, setLoadingTarget] = useState<string>();
  const request = useRef<AbortController | null>(null);
  const picked = useRef<{ target: string; ref: GitRef } | undefined>(undefined);

  if (loadingTarget !== undefined && (loadingTarget !== target || !canSwitch)) setLoadingTarget(undefined);

  useLayoutEffect(
    () => () => {
      request.current?.abort();
      request.current = null;
    },
    [target, canSwitch],
  );

  async function load() {
    if (!canSwitch || request.current || branchSwitch.busy) return;
    const controller = new AbortController();
    request.current = controller;
    setLoadingTarget(target);
    const refs = await branchSwitch.list(controller.signal);

    if (controller.signal.aborted) return;
    request.current = null;
    setLoadingTarget(undefined);

    if (!refs) return;
    setResult({ target, refs });
    open();
  }

  return {
    refs: result?.target === target ? result.refs : undefined,
    loading: loadingTarget === target,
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

export function CheckoutBranchSection({ draft, onSwitch }: { draft: WorkspaceDraft; onSwitch: () => void }) {
  const anchor = usePickerAnchor();
  const [visible, setVisible] = useState(false);
  const branches = useCheckoutBranches(draft, () => setVisible(true));
  const { loading } = branches;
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
        ref={anchor}
        onPress={branches.load}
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
      <BranchPicker
        anchor={anchor}
        visible={visible}
        onClose={() => setVisible(false)}
        onDismiss={() => {
          if (branches.apply()) onSwitch();
        }}
        disabled={!branches.canSwitch}
        choices={{
          kind: "switch",
          refs: branches.refs?.refs ?? [],
          value: branches.refs?.currentBranch || undefined,
          onSelect: (ref) => {
            setVisible(false);
            branches.select(ref);
          },
        }}
      />
    </View>
  );
}
