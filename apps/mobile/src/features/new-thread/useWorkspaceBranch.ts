import { useLayoutEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import { Code, ConnectError } from "@connectrpc/connect";
import type { GitRef, GitRefs, ui } from "@canopy/contracts";
import { safeFailureDetail } from "@canopy/domain/failures";
import { useSession } from "../../state/session";

export function useWorkspaceBranch(workspaceId: string, worktreeId: string, queryKey: string, enabled: boolean) {
  const { client, queries } = useSession();
  const targetKey = JSON.stringify([queryKey, worktreeId]);
  const active = useRef<AbortController | null>(null);
  const switching = useRef(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ key: string; error: boolean; message: string; detail?: string }>();

  useLayoutEffect(() => {
    const lifetime = new AbortController();
    active.current = lifetime;

    return () => lifetime.abort();
  }, [client, targetKey, enabled]);

  const target = { workspaceId, worktreeId };

  async function load(signal?: AbortSignal) {
    if (!client || !enabled) return;

    const result = await client.api.listWorkspaceBranches(target, { signal, timeoutMs: 35_000 });

    if (!result.supported || !result.refs) {
      throw new ConnectError(
        result.detail || "Choose a workspace with a Git checkout to switch branches.",
        Code.FailedPrecondition,
      );
    }

    return result.refs;
  }

  function reportFailure(cause: unknown, fallback: string) {
    const failure = ConnectError.from(cause);
    const detail = safeFailureDetail(failure.rawMessage);

    if (failure.code === Code.Unimplemented) {
      setFeedback({ key: targetKey, error: true, message: "Update Canopy to switch branches." });

      return;
    }

    const actionable = failure.code === Code.InvalidArgument || failure.code === Code.FailedPrecondition;
    setFeedback({
      key: targetKey,
      error: true,
      message: actionable && detail ? detail : fallback,
      detail: actionable ? undefined : detail,
    });
  }

  async function change(ref: GitRef) {
    const lifetime = active.current?.signal;

    if (!client || !enabled || !lifetime || lifetime.aborted || switching.current) return;
    switching.current = true;
    setBusy(true);
    setFeedback(undefined);

    try {
      let dirty = Boolean((await load(lifetime))?.dirty);

      while (!lifetime.aborted) {
        if (dirty && !(await confirmStash(ref.name))) return;

        if (lifetime.aborted) return;

        try {
          // Once sent, the checkout write may continue even if the screen closes.
          const result = await client.api.switchWorkspaceBranch(
            { ...target, branch: ref.name, remote: ref.remote, stashChanges: dirty },
            { timeoutMs: 130_000 },
          );

          const current = queries.snapshot<ui.ListGitRefsResponse>(queryKey).data;

          if (current?.supported) queries.set(queryKey, withBranch(current, worktreeId, result.refs));

          if (result.detail && !lifetime.aborted) {
            setFeedback({
              key: targetKey,
              error: false,
              message: "Branch switched. Check this directory before continuing.",
              detail: safeFailureDetail(result.detail),
            });
          }

          return;
        } catch (cause) {
          // Files can change after the read. Retry with stash only after explicit consent.
          if (dirty || lifetime.aborted || !(await load(lifetime).catch(() => undefined))?.dirty) throw cause;

          dirty = true;
        } finally {
          queries.invalidate(queryKey);
        }
      }
    } catch (cause) {
      if (!lifetime.aborted) {
        reportFailure(cause, "Could not switch branches. Open Workspace and branch to try again.");
      }
    } finally {
      switching.current = false;
      setBusy(false);
    }
  }

  return {
    busy,
    isSwitching: () => switching.current,
    feedback: feedback?.key === targetKey ? feedback : undefined,
    async list(signal: AbortSignal) {
      setFeedback(undefined);

      try {
        return await load(signal);
      } catch (cause) {
        if (!signal.aborted) reportFailure(cause, "Could not load branches. Check the connection and try again.");

        return undefined;
      }
    },
    change,
  };
}

function withBranch(current: ui.ListGitRefsResponse, worktreeId: string, refs?: GitRefs): ui.ListGitRefsResponse {
  if (!worktreeId) return { ...current, refs: refs ?? (current.refs && { ...current.refs, currentBranch: "" }) };

  return {
    ...current,
    worktrees: current.worktrees.map((tree) =>
      tree.id === worktreeId ? { ...tree, branch: refs?.currentBranch ?? "", detachedCommit: "" } : tree,
    ),
  };
}

function confirmStash(branch: string) {
  return new Promise<boolean>((resolve) => {
    Alert.alert(
      "Switch branch?",
      `Canopy sets aside uncommitted changes, including new files, before switching to “${branch}”. It restores them after switching. If changes conflict, Canopy keeps the stash. Resolve conflicts in your terminal.`,
      [
        { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
        { text: "Switch branch", onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}
