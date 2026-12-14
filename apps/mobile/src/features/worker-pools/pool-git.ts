import { useEffect, useRef, useState } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import type { ui } from "@canopy/contracts";
import type { QueryCache } from "@canopy/domain/shared-query";
import { useSharedQuery } from "../../state/queries";
import { useSession } from "../../state/session";

function key(projectId: string) {
  return `PoolGit:get:${projectId}`;
}

/** A late confirmation or effect must still refer to the current read for this pairing. */
export function currentGit(queries: QueryCache, settings: ui.PoolGitSettings) {
  const snapshot = queries.snapshot<ui.PoolGitSettings>(key(settings.projectId));

  return !queries.disposed && snapshot.data === settings && !snapshot.loading && !snapshot.stale && !snapshot.error;
}

/** A project can have a deploy key before the user finishes setting up the repository. */
export function usePoolGit(projectId: string, enabled: boolean) {
  const { client, queries } = useSession();
  const id = key(projectId);

  const query = useSharedQuery(
    id,
    (signal) => client!.api.poolGit({ projectId, action: "get" }, { signal }),
    enabled && !!client,
    0,
  );

  const data = query.data?.projectId === projectId ? query.data : undefined;
  const loading = enabled && (query.loading || (!query.error && (!query.loaded || query.stale)));
  const configured = data?.publicKey && data.url && data.branch && data.fingerprint && data.revision;

  return {
    data,
    loading,
    failed: !!query.error,
    settings: enabled && configured && !loading && !query.error ? data : undefined,
    refresh: () => queries.invalidate(id),
  };
}

type Remote = Pick<ui.PoolGitSettings, "url" | "branch" | "fingerprint">;

export function matchesCheckout(result: ui.PoolGitSettings, settings: ui.PoolGitSettings, remote: Remote = settings) {
  return (
    result.projectId === settings.projectId &&
    result.publicKey === settings.publicKey &&
    result.url === remote.url &&
    result.branch === remote.branch &&
    result.fingerprint === remote.fingerprint &&
    /^[0-9a-f]{40}$/.test(result.head) &&
    /^[0-9a-f]{64}$/.test(result.checkoutRevision)
  );
}

type Action = "generate" | "probe" | "save" | "rotate" | "delete";

export function gitFailure(action: Action | "check", cause: unknown) {
  // The gateway supplies actionable validation messages. Keep transport diagnostics out of the sheet.
  if (cause instanceof ConnectError && (cause.code === Code.InvalidArgument || cause.code === Code.FailedPrecondition))
    return cause.rawMessage;

  if (action === "probe") return "Couldn’t get the fingerprint. Check the SSH URL and try again.";

  if (action === "check") return "Canopy couldn’t verify the branch. Check the project’s SSH settings.";

  if (action === "save") return "Couldn’t verify access. Check the deploy key, branch and fingerprint.";

  return "Couldn’t confirm the key change. Reopen SSH settings to check the key.";
}

export function useGitEditor(settings: ui.PoolGitSettings, close: () => void) {
  const { client, queries } = useSession();
  const { projectId, revision } = settings;
  const [url, setUrl] = useState(settings.url);
  const [branch, setBranch] = useState(settings.branch);
  const [fingerprint, setFingerprint] = useState(settings.fingerprint);
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState<Action>();
  const [error, setError] = useState<{ action: Action; message: string }>();
  const session = useRef<{ signal: AbortSignal; running: boolean } | null>(null);

  // The confirmation dialog can outlive the editor that opened it.
  useEffect(() => {
    const controller = new AbortController();
    session.current = { signal: controller.signal, running: false };

    return () => controller.abort();
  }, [client]);

  const remote = { url: url.trim(), branch: branch.trim(), fingerprint: fingerprint.trim() };
  const trusted = !!settings.fingerprint && settings.url === remote.url && settings.fingerprint === remote.fingerprint;
  const canSave = !!(revision && remote.url && remote.branch && remote.fingerprint && (trusted || verified));

  function replaceFingerprint(value: string) {
    setVerified(false);
    setFingerprint(value);
    setError(undefined);
  }

  async function submit(action: Action) {
    const request = session.current;

    if (!client || !request || request.signal.aborted || request.running) return;

    if (!currentGit(queries, settings) || (action === "save" && !canSave)) return;

    const { signal } = request;
    request.running = true;
    setBusy(action);
    setError(undefined);

    try {
      if (action === "probe") replaceFingerprint("");

      const fields =
        action === "probe" ? { url: remote.url } : action === "save" ? { revision, ...remote } : { revision };

      const result = await client.api.poolGit({ projectId, action, ...fields }, { signal, timeoutMs: 40_000 });

      if (signal.aborted || !currentGit(queries, settings)) return;

      if (result.projectId !== projectId) throw new Error("Project changed");

      if (action === "probe") {
        if (result.url !== remote.url || !result.fingerprint) throw new Error("Missing host fingerprint");
        replaceFingerprint(result.fingerprint);

        return;
      }

      if (action === "save" && (!result.revision || !matchesCheckout(result, settings, remote)))
        throw new Error("Unconfirmed checkout");

      if (action === "delete" || action === "save") close();
    } catch (cause) {
      if (!signal.aborted && currentGit(queries, settings)) setError({ action, message: gitFailure(action, cause) });
    } finally {
      // A write may have reached the gateway even if the sheet closed or its reply was lost.
      if (action !== "probe") queries.invalidate(key(projectId));
      request.running = false;

      if (!signal.aborted) setBusy(undefined);
    }
  }

  return {
    busy,
    keyError: error && error.action !== "probe" && error.action !== "save" ? error.message : "",
    remoteError: error?.action === "save" || error?.action === "probe" ? error.message : "",
    url,
    branch,
    fingerprint,
    trusted,
    verified,
    canSave,
    submit,
    setVerified,
    changeFingerprint(value: string) {
      if (!session.current?.running) replaceFingerprint(value);
    },
    changeUrl(value: string) {
      if (session.current?.running) return;
      setUrl(value);
      replaceFingerprint("");
    },
    changeBranch(value: string) {
      if (session.current?.running) return;
      setBranch(value);
      setError(undefined);
    },
  };
}
