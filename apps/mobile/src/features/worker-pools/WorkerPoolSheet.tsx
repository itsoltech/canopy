import { useState } from "react";
import type { ui } from "@canopy/contracts";
import { Button, Notice, Sheet } from "../../ui/components";
import { SettingsGroup, SettingsGroupHeader, SettingsRow } from "../settings/SettingsGroup";
import { PoolLeaseRow } from "./PoolLeaseRow";
import { useSession } from "../../state/session";
import { ProjectGitAccess } from "./editor/PoolProjects";
import { PoolTailscale } from "./PoolTailscale";
import { PoolEditor } from "./editor/PoolEditor";
import type { EditorTarget } from "./editor/steps";
import { PoolActions } from "./PoolActions";
import { PoolGitButton } from "./PoolGitSettings";
import { PoolRequest } from "./PoolRequest";
import { finished, isPoolProject, usePoolAccess, useWorkerPools, type PoolCatalog } from "./pools";

interface Target {
  project?: ui.Project;
  preferred?: string;
  committedOnly?: boolean;
  onUse?: (workspace: ui.Workspace) => void;
}

export function ManagePoolsButton({ project }: { project?: ui.Project }) {
  const [open, setOpen] = useState(false);
  const local = !project || isPoolProject(project);
  const { supported } = usePoolAccess(local);

  if (!local || !supported) return null;

  return (
    <>
      <Button title="Manage pools" onPress={() => setOpen(true)} />
      <WorkerPoolSheet project={project} visible={open} onClose={() => setOpen(false)} />
    </>
  );
}

export function WorkerPoolSheet({ visible, onClose, ...target }: Target & { visible: boolean; onClose: () => void }) {
  const { session } = useSession();

  return (
    <Sheet title="Worker pools" visible={visible} onClose={onClose}>
      {visible && <PoolPanel key={session?.deviceId + "-" + target.project?.id} {...target} />}
    </Sheet>
  );
}

function PoolPanel({ project, preferred, committedOnly, onUse }: Target) {
  const catalog = useWorkerPools(project, true, true);
  const { snapshot, leases, live, canRequest } = catalog;
  const [requesting, setRequesting] = useState<boolean>();
  const [selected, setSelected] = useState("");
  const [editor, setEditor] = useState<EditorTarget>();
  const [workerPool, setWorkerPool] = useState<string>();
  const active = leases.filter((lease) => !lease.trial && (!finished(lease) || lease.id === selected));
  const recent = leases.filter((lease) => !lease.trial && finished(lease) && lease.id !== selected);
  const pool = catalog.pools.find(({ id }) => id === workerPool);
  const showRequest = project && canRequest && (requesting ?? (Boolean(onUse) && !active.length));

  if (!live && !snapshot.data) return <Notice>Reconnect to this gateway to manage worker pools.</Notice>;

  if (snapshot.error && !snapshot.data)
    return (
      <>
        <Notice error>Couldn’t load worker pools. Check the connection and retry.</Notice>
        <Button title="Retry" busy={snapshot.loading} onPress={catalog.refresh} />
      </>
    );

  if (!snapshot.data) return <Notice>Loading worker pools…</Notice>;

  return (
    <>
      <ConnectionState catalog={catalog} />
      {showRequest ? (
        <PoolRequest
          project={project}
          catalog={catalog}
          preferred={preferred}
          committedOnly={committedOnly}
          onRequested={(lease) => {
            setRequesting(false);
            setSelected(lease.id);
            catalog.received(lease);
          }}
        />
      ) : (
        <>
          <SettingsGroupHeader
            title={project?.name ?? "On-demand workers"}
            actions={<Button title="Refresh" disabled={snapshot.loading} onPress={catalog.refresh} />}
          />
          {active.length > 0 && (
            <ActiveWorkers
              leases={active.sort((a, b) => Number(b.id === selected) - Number(a.id === selected))}
              catalog={catalog}
              onUse={onUse}
              collapse={!onUse && !selected && !!catalog.pools.length && !active.some((lease) => lease.error)}
            />
          )}
          {project && canRequest && <Button title="Request worker" onPress={() => setRequesting(true)} />}
          {catalog.canClone &&
            (project ? (
              <PoolGitButton project={project} />
            ) : (
              <SettingsGroup>
                <ProjectGitAccess />
              </SettingsGroup>
            ))}
          {(!onUse || !canRequest) && (
            <PoolPolicies project={project} catalog={catalog} edit={setEditor} viewWorkers={setWorkerPool} />
          )}
        </>
      )}
      {showRequest && (active.length > 0 || !onUse) && (
        <Button title="Show pools" onPress={() => setRequesting(false)} />
      )}
      {editor && (
        <PoolEditor
          catalog={catalog}
          snapshot={snapshot.data}
          target={editor}
          close={() => setEditor((current) => (current === editor ? undefined : current))}
        />
      )}
      <WorkerHistory leases={recent} catalog={catalog} />
      <Sheet title="Pool workers" visible={!!pool} onClose={() => setWorkerPool(undefined)}>
        {pool && <PoolWorkers key={pool.id} pool={pool} catalog={catalog} project={project} onUse={onUse} />}
      </Sheet>
    </>
  );
}

function ConnectionState({ catalog }: { catalog: PoolCatalog }) {
  return (
    <>
      {!catalog.live && <Notice>Reconnect to this gateway to manage worker pools.</Notice>}
      {catalog.snapshot.error && (
        <>
          <Notice error>Couldn’t refresh worker pools. Check the connection and retry.</Notice>
          <Button title="Retry" busy={catalog.snapshot.loading} onPress={catalog.refresh} />
        </>
      )}
    </>
  );
}

interface WorkerRows {
  catalog: PoolCatalog;
  leases: ui.WorkerPoolLease[];
}

function WorkerList({ catalog, leases, onUse, title }: WorkerRows & Pick<Target, "onUse"> & { title?: string }) {
  return (
    <SettingsGroup title={title}>
      {leases.map((lease) => (
        <PoolLeaseRow key={lease.id} lease={lease} catalog={catalog} onUse={onUse} />
      ))}
    </SettingsGroup>
  );
}

function ActiveWorkers({
  catalog,
  leases,
  onUse,
  collapse,
}: WorkerRows & Pick<Target, "onUse"> & { collapse?: boolean }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      {collapse && (
        <Button
          title={open ? "Hide workers" : `Show all workers (${leases.length.toLocaleString()})`}
          onPress={() => setOpen(!open)}
        />
      )}
      {(!collapse || open) && <WorkerList leases={leases} catalog={catalog} onUse={onUse} />}
    </>
  );
}

function WorkerHistory({ leases, catalog }: WorkerRows) {
  const [open, setOpen] = useState(false);

  if (!leases.length) return null;

  return (
    <>
      <Button title={open ? "Hide history" : "Show history"} variant="text" onPress={() => setOpen(!open)} />
      {open && <WorkerList leases={leases} catalog={catalog} title="Recent workers" />}
    </>
  );
}

function PoolWorkers({ pool, catalog, project, onUse }: Target & { pool: ui.WorkerPool; catalog: PoolCatalog }) {
  const leases = catalog.leases.filter((lease) => lease.poolId === pool.id);
  const active = leases.filter((lease) => !finished(lease));

  return (
    <>
      <SettingsGroupHeader
        title={pool.name}
        description={project?.name}
        actions={<Button title="Refresh" disabled={catalog.snapshot.loading} onPress={catalog.refresh} />}
      />
      <ConnectionState catalog={catalog} />
      {active.length ? (
        <WorkerList catalog={catalog} leases={active} onUse={onUse} />
      ) : (
        <Notice>{project ? "No active workers for this project" : "No active workers in this pool"}</Notice>
      )}
      <WorkerHistory catalog={catalog} leases={leases.filter(finished)} />
    </>
  );
}

function PoolPolicies({
  catalog,
  project,
  edit,
  viewWorkers,
}: {
  catalog: PoolCatalog;
  project?: ui.Project;
  edit: (target: EditorTarget) => void;
  viewWorkers: (id: string) => void;
}) {
  return (
    <SettingsGroup
      title="Pool settings"
      actions={
        catalog.canConfigure && (
          <Button
            title="Add worker pool"
            disabled={!catalog.live || !!catalog.snapshot.error}
            onPress={() => edit({ kind: "add", projectId: project?.id })}
          />
        )
      }
    >
      {catalog.canConfigure && <PoolTailscale catalog={catalog} />}
      {!catalog.pools.length && (
        <SettingsRow
          title={project ? "No pools for this project" : "No worker pools"}
          description={
            catalog.canConfigure ? "A new pool starts disabled." : "Update Canopy on the gateway to add a pool here."
          }
        />
      )}
      {catalog.pools.map((pool) => (
        <PoolActions key={pool.id} pool={pool} catalog={catalog} edit={edit} viewWorkers={() => viewWorkers(pool.id)} />
      ))}
    </SettingsGroup>
  );
}
