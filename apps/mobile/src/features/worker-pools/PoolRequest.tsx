import { useEffect, useState } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import { randomUUID } from "expo-crypto";
import type { ui } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { useOverview } from "../../state/overview";
import { Button, Notice } from "../../ui/components";
import { SettingChoice, SettingOptions, SettingsGroup, SettingsRow, SettingToggle } from "../settings/SettingsGroup";
import { useSettingsAction, workersFollowStream } from "../settings/resource";
import { PoolApproval } from "./PoolApproval";
import { PoolGitReview, ProjectSetup } from "./PoolGitReview";
import { GitReadState, PoolGitButton } from "./PoolGitSettings";
import { usePoolGit } from "./pool-git";
import { dockerHostSummary, hourlyEstimate, infrastructureName, limits, type PoolCatalog } from "./pools";

interface Props {
  project: ui.Project;
  catalog: PoolCatalog;
  preferred?: string;
  committedOnly?: boolean;
  onRequested: (lease: ui.WorkerPoolLease) => void;
}

function sourceOptions(project: ui.Project, workers: ui.Worker[], leases: ui.WorkerPoolLease[], clone: boolean) {
  const reserved = new Set(leases.map((lease) => lease.workerId));
  const sources = new Map<string, ui.Worker>();

  for (const worker of workers) {
    if (worker.owned && !worker.nodeId && !worker.revokedAt && !reserved.has(worker.id)) sources.set(worker.id, worker);
  }

  return project.workspaces.flatMap((workspace) => {
    const worker = sources.get(workspace.workerId);

    if (!worker || workspace.projectId !== project.id) return [];
    const reason = !worker.online ? "Offline" : !clone && !worker.workspaceCopy ? "Update worker" : undefined;

    return [
      {
        value: workspace.id,
        label: worker.name,
        description: workspace.rootPath,
        badge: reason,
        disabled: !clone && Boolean(reason),
        wrapLabel: true,
      },
    ];
  });
}

type Transfer = "copy" | "clone";

function defaultSource(options: ReturnType<typeof sourceOptions>, preferred?: string) {
  return options.find((s) => !s.disabled && s.value === preferred)?.value ?? options.find((s) => !s.disabled)?.value;
}

function useSelection({ project, catalog, preferred, committedOnly = false }: Props) {
  const { workers } = useOverview();
  const pools = catalog.pools.filter((p) => p.policy?.enabled);
  const [poolId, setPool] = useState(pools[0]?.id);
  const pool = pools.find((p) => p.id === poolId);
  const [transfer, setTransfer] = useState<Transfer>("copy");
  const clone = transfer === "clone";
  const git = usePoolGit(project.id, clone && catalog.live && catalog.canClone);
  const leases = catalog.snapshot.data?.leases ?? [];
  const sources = sourceOptions(project, workers, leases, clone);
  const [sourceId, setSource] = useState(() => defaultSource(sources, preferred));
  const source = sources.find((s) => s.value === sourceId);
  const [includeChanges, setIncludeChanges] = useState(false);

  return {
    git,
    canClone: catalog.canClone,
    pools,
    pool,
    dockerWorkers: catalog.snapshot.data?.dockerWorkers,
    transfer,
    clone,
    sources,
    source,
    committedOnly,
    includeChanges: !committedOnly && includeChanges,
    choosePool(id: string) {
      setPool(id);
      setIncludeChanges(false);
    },
    chooseTransfer(next: Transfer) {
      if (next === transfer) return;
      const options = sourceOptions(project, workers, leases, next === "clone");
      setSource(defaultSource(options, sourceId ?? preferred));
      setTransfer(next);
      setIncludeChanges(false);
    },
    chooseWorkspace(id: string) {
      setSource(id);
      setIncludeChanges(false);
    },
    toggleChanges: setIncludeChanges,
  };
}

export function PoolRequest(props: Props) {
  const { project, catalog, onRequested } = props;
  const selection = useSelection(props);
  const { clone, git, pool, source, includeChanges } = selection;
  const host = pool && dockerHostSummary(pool, selection.dockerWorkers);
  const [failure, setFailure] = useState<{ requestId: string; message: string }>();
  const request = useSettingsAction(workersFollowStream);
  const [editing, setEditing] = useState(false);

  if (editing && (!clone || !catalog.canClone)) setEditing(false);

  async function submit(revision: string, clientRequestId: string, gitHead = "") {
    if (!source || source.disabled || !pool || !catalog.live || catalog.snapshot.error || !revision) return;

    if (clone !== Boolean(gitHead) || (clone && (editing || !git.settings))) return;
    setFailure(undefined);

    const result = await request.run(
      (api) =>
        api.requestPoolWorker({
          clientRequestId,
          poolId: pool.id,
          poolRevision: pool.revision,
          projectId: project.id,
          sourceWorkspaceId: source.value,
          includeChanges: !clone && includeChanges,
          revision,
          gitHead,
        }),
      "",
      (cause) => {
        setFailure({
          requestId: clientRequestId,
          message: poolError(cause, "Couldn’t confirm the request. Retry here to avoid starting a second worker."),
        });
        catalog.refresh();
      },
    );

    if (result) onRequested(result);
  }

  // A new selection must discard the previous preview, consent and request ID.
  const key = JSON.stringify([
    project.id,
    source?.value,
    source?.description,
    pool?.id,
    pool?.revision,
    pool?.dockerHost,
    pool?.dockerTarget,
    pool?.profileId,
    pool?.hourlyUsd,
    pool?.ttlMinutes,
    pool?.runSetup,
    clone ? git.settings?.revision : includeChanges,
  ]);

  function review() {
    if (!source || source.disabled || !pool)
      return (
        <Notice>
          {!selection.sources.length
            ? "Add this project to a permanent worker in Settings → Projects."
            : clone
              ? "Choose an enabled pool and a workspace for results."
              : "Choose an enabled pool and an online worker. Update the worker if needed."}
        </Notice>
      );

    if (clone)
      return (
        git.settings && (
          <PoolGitReview
            key={key}
            settings={git.settings}
            pool={pool}
            host={host}
            busy={request.busy}
            failure={failure}
            onRetry={git.refresh}
            onSubmit={submit}
          />
        )
      );

    return (
      <PreviewRequest
        key={key}
        sourceWorkspaceId={source.value}
        includeChanges={includeChanges}
        pool={pool}
        host={host}
        busy={request.busy}
        failure={failure}
        onSubmit={submit}
      />
    );
  }

  return (
    <>
      <PoolFields title={project.name} selection={selection} busy={request.busy} />
      {clone && source?.badge && <Notice>This worker is offline. Reconnect it to receive results.</Notice>}
      {clone && catalog.canClone && (
        <>
          {catalog.live && !editing && !git.settings && <GitReadState git={git} />}
          <PoolGitButton project={project} disabled={request.busy} onOpenChange={setEditing} />
        </>
      )}
      {clone && !catalog.canClone && (
        <Notice>SSH cloning is unavailable. Reopen worker pools to check the gateway.</Notice>
      )}
      {catalog.live && !catalog.snapshot.error && !editing && review()}
    </>
  );
}

function PoolFields({
  title,
  selection,
  busy,
}: {
  title: string;
  selection: ReturnType<typeof useSelection>;
  busy: boolean;
}) {
  const { pool, pools, clone, sources, source, dockerWorkers } = selection;

  function summary(item: ui.WorkerPool) {
    return [dockerHostSummary(item, dockerWorkers) || infrastructureName(item), hourlyEstimate(item)].join("\n");
  }

  return (
    <SettingsGroup title={title}>
      <SettingChoice
        compact
        title="Worker pool"
        value={pool?.id ?? ""}
        options={pools.map((p) => ({ value: p.id, label: p.name, description: summary(p), wrapLabel: true }))}
        description={pool ? summary(pool) : "Choose another pool."}
        disabled={busy || (!!pool && pools.length === 1)}
        onChange={selection.choosePool}
      />
      {pool && <SettingsRow title="Runtime" description={limits(pool)} />}
      {(selection.canClone || clone) && (
        <SettingOptions<Transfer>
          title="Project source"
          value={selection.transfer}
          options={[
            { value: "copy", label: "Copy workspace" },
            { value: "clone", label: "Clone via SSH", disabled: !selection.canClone },
          ]}
          disabled={busy}
          onChange={selection.chooseTransfer}
        />
      )}
      <SettingChoice
        compact
        title={clone ? "Workspace for results" : "Source workspace"}
        value={source?.value ?? ""}
        options={sources}
        description={
          source
            ? [source.description, source.badge].filter(Boolean).join(" · ")
            : "Choose a workspace on a permanent worker."
        }
        disabled={busy || !sources.length || (!!source && sources.length === 1)}
        onChange={selection.chooseWorkspace}
      />
      {!clone && selection.committedOnly && (
        <SettingsRow title="Current Git commit only" description="Local edits stay on the source worker." />
      )}
      {!clone && !selection.committedOnly && (
        <SettingToggle
          title="Include local changes"
          description="Copy eligible changes and untracked files from the current checkout."
          value={selection.includeChanges}
          disabled={busy || !source || source.disabled}
          onChange={selection.toggleChanges}
        />
      )}
    </SettingsGroup>
  );
}

function poolError(cause: unknown, fallback: string) {
  return cause instanceof ConnectError &&
    (cause.code === Code.InvalidArgument || cause.code === Code.FailedPrecondition)
    ? cause.rawMessage
    : fallback;
}

/** Remount for every selection. An older response can never authorize a different snapshot. */
function PreviewRequest({
  sourceWorkspaceId,
  includeChanges,
  pool,
  host,
  busy,
  failure,
  onSubmit,
}: {
  sourceWorkspaceId: string;
  includeChanges: boolean;
  pool: ui.WorkerPool;
  host?: string;
  busy: boolean;
  failure?: { requestId: string; message: string };
  onSubmit: (revision: string, clientRequestId: string) => Promise<void>;
}) {
  const { client } = useSession();
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<{ preview: ui.PoolWorkspacePreview; requestId: string }>();
  const [error, setError] = useState("");

  useEffect(() => {
    if (!client) return;
    const controller = new AbortController();
    const { signal } = controller;
    const fallback = "Couldn’t preview this checkout. Check Git and update the source worker, then retry.";

    void client.api
      .previewPoolWorkspace({ sourceWorkspaceId, includeChanges }, { signal, timeoutMs: 125_000 })
      .then((preview) => {
        if (signal.aborted) return;

        if (preview.revision) setResult({ preview, requestId: randomUUID() });
        else setError(fallback);
      })
      .catch((cause) => {
        if (!signal.aborted) setError(poolError(cause, fallback));
      });

    return () => controller.abort();
  }, [client, sourceWorkspaceId, includeChanges, attempt]);

  if (error)
    return (
      <>
        <Notice error>{error}</Notice>
        <Button
          title="Retry preview"
          onPress={() => {
            setError("");
            retry(attempt + 1);
          }}
        />
      </>
    );

  if (!result) return <Notice>Checking the source workspace…</Notice>;

  const { preview, requestId } = result;

  return (
    <>
      <SettingsGroup
        title="Project copy"
        actions={
          <Button
            title="Refresh preview"
            disabled={busy}
            onPress={() => {
              setResult(undefined);
              retry(attempt + 1);
            }}
          />
        }
      >
        <SettingsRow
          title={[preview.branch || "Detached HEAD", preview.head.slice(0, 8)].filter(Boolean).join(" · ")}
          description={
            includeChanges ? "Latest commit (HEAD) with eligible local changes" : "Latest commit (HEAD) only"
          }
        />
        <SettingsRow
          title="Files on the source worker"
          description={`${preview.changedFiles.toLocaleString()} changed · ${preview.untrackedFiles.toLocaleString()} untracked`}
        />
        {preview.excluded.length > 0 && <ExcludedPaths paths={preview.excluded} />}
        {pool.runSetup && <ProjectSetup />}
      </SettingsGroup>
      <Notice>
        The worker receives the commit, including its author and message. Canopy excludes ignored files and blocks
        detected secrets. Check for other sensitive data before copying.
      </Notice>
      <PoolApproval
        key={requestId}
        pool={pool}
        host={host}
        scope={includeChanges ? "changes" : "commit"}
        busy={busy}
        failure={failure}
        requestId={requestId}
        onSubmit={() => void onSubmit(preview.revision, requestId)}
      />
    </>
  );
}

function ExcludedPaths({ paths }: { paths: string[] }) {
  const [shown, setShown] = useState(0);

  return (
    <SettingsRow
      title={`Excluded changes · ${paths.length.toLocaleString()}`}
      description={["These changes stay on the source worker.", ...paths.slice(0, shown)].join("\n")}
    >
      {shown < paths.length && (
        <Button title={shown ? "Show more" : "Show exclusions"} size="sm" onPress={() => setShown(shown + 20)} />
      )}
      {shown > 0 && <Button title="Hide exclusions" size="sm" onPress={() => setShown(0)} />}
    </SettingsRow>
  );
}
