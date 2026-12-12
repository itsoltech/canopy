import { create, fromJsonString, isMessage, toBinary, type Message } from "@bufbuild/protobuf";

import { timestampFromDate } from "@bufbuild/protobuf/wkt";

import { Code, ConnectError } from "@connectrpc/connect";

import {
  computerLink as link,
  Provider,
  type ProviderProfile,
  ProviderProfileSchema,
  ThreadEventSchema,
  ui,
} from "@canopy/contracts";

import { linkedCliTool, type LinkedCliAccess } from "./cli-access.ts";
import { linkedMessage } from "./remote.ts";

import { ThreadMirror } from "./mirror.ts";
import { withoutDeviceInventory } from "../device-inventories.ts";

export const SNAPSHOT_LISTS = ["turns", "items", "interactions", "notices", "steers", "busDeliveries"] as const;

/** Pack repeated fields without changing the legacy snapshot/delta envelope or its atomic checkpoint. */
function* fragments(snapshot: ui.ThreadSnapshot): Generator<ui.ThreadSnapshot> {
  for (const field of SNAPSHOT_LISTS) {
    let fragment = create(ui.ThreadSnapshotSchema);
    let bytes = 0;

    for (const value of snapshot[field]) {
      const size = toBinary(ui.ThreadSnapshotSchema, create(ui.ThreadSnapshotSchema, { [field]: [value] })).length;

      if (bytes && bytes + size > 32 * 1024) {
        yield fragment;
        fragment = create(ui.ThreadSnapshotSchema);
        bytes = 0;
      }

      // SAFETY: The same repeated-field key selects values of the same generated protobuf type.
      const values = fragment[field] as (typeof snapshot)[typeof field][number][];
      values.push(value);
      bytes += size;

      if (bytes >= 32 * 1024) {
        yield fragment;
        fragment = create(ui.ThreadSnapshotSchema);
        bytes = 0;
      }
    }

    if (bytes) yield fragment;
  }
}

/** Whole timelines have no retention/size cap; each transport message is bounded independently. */
export function* snapshotFrames(snapshot: ui.ThreadSnapshot, previousCursor = ""): Generator<link.MirrorUpdate> {
  yield create(link.MirrorUpdateSchema, {
    previousCursor,
    snapshotStart: true,
    snapshot: {
      thread: snapshot.thread,
      lastSeq: snapshot.lastSeq,
      goal: snapshot.goal,
      historyVersion: snapshot.historyVersion,
    },
  });

  for (const fragment of fragments(snapshot))
    yield create(link.MirrorUpdateSchema, { previousCursor, snapshot: fragment });

  yield create(link.MirrorUpdateSchema, { previousCursor, snapshotEnd: true });
}

export function* deltaFrames(delta: ui.ThreadSnapshotDelta, previousCursor: string): Generator<link.MirrorUpdate> {
  const snapshot = delta.snapshot;

  if (!snapshot?.thread) throw new ConnectError("Missing thread delta", Code.Internal);
  yield create(link.MirrorUpdateSchema, {
    previousCursor,
    deltaStart: true,
    delta: {
      ...delta,
      snapshot: create(ui.ThreadSnapshotSchema, {
        thread: snapshot.thread,
        lastSeq: snapshot.lastSeq,
        goal: snapshot.goal,
        historyVersion: snapshot.historyVersion,
      }),
    },
  });

  for (const fragment of fragments(snapshot))
    yield create(link.MirrorUpdateSchema, { previousCursor, delta: { snapshot: fragment } });

  yield create(link.MirrorUpdateSchema, { previousCursor, deltaEnd: true });
}

/** A remote picker needs the instance identity and its reported sandbox limits. */
export function pickerProfile(profile: ProviderProfile): ProviderProfile {
  const support = profile.sandboxSupport;

  return create(ProviderProfileSchema, {
    id: profile.id,
    providers: profile.providers,
    available: profile.available,
    sandboxSupport: support && {
      offline: support.offline,
      domains: support.domains,
      offlineReason: support.offlineReason,
      domainsReason: support.domainsReason,
    },
  });
}

/** ACP launch settings belong to the home. Only expose the status fields used by the linked picker. */
function pickerInstance(instance: ui.WorkerInstance) {
  const status = instance.harness === Provider.ACP ? instance.status : undefined;

  return create(ui.WorkerInstanceSchema, {
    harness: instance.harness,
    id: instance.id,
    label: instance.label,
    accentColor: instance.accentColor,
    agentId: instance.agentId,
    enabled: instance.enabled,
    available: instance.available,
    detail: instance.harness === Provider.ACP ? publicAcpDetail(instance.available) : instance.detail,
    favorites: instance.favorites,
    kind: instance.kind,
    status: status && {
      workerId: status.workerId,
      enabled: status.enabled,
      explicit: status.explicit,
      reported: status.reported,
      available: status.available,
      detail: publicAcpDetail(status.available),
      version: status.version,
      synced: status.synced,
      kind: status.kind,
      checkedAt: status.checkedAt,
      threadCount: status.threadCount,
    },
  });
}

function publicAcpDetail(available: boolean) {
  return available ? "" : "Check this ACP agent on its home computer.";
}

export function shareWorker(worker: ui.Worker, cliAccess: LinkedCliAccess): ui.Worker {
  return {
    ...worker,
    providers: worker.providers.map((p) =>
      p.provider === Provider.ACP ? { ...p, detail: publicAcpDetail(p.available) } : p,
    ),
    profiles: worker.profiles.map((p) => (p.providers.includes(Provider.ACP) ? pickerProfile(p) : p)),
    cliTools: worker.cliTools.map((t) => linkedCliTool(t, cliAccess)),
    providerInstances: worker.providerInstances.map((i) => (i.harness === Provider.ACP ? pickerInstance(i) : i)),
  };
}

/** The unary overview, the initial stream snapshot, and later worker changes use the same wire projection. */
export function shareAcpOverview(message: Message, cliAccess: LinkedCliAccess) {
  const project = (w: ui.Worker) => shareWorker(w, cliAccess);

  if (isMessage(message, ui.CheckCliUpdatesResponseSchema)) {
    message.latest = message.latest.flatMap((t) =>
      t.provider !== Provider.ACP
        ? [t]
        : cliAccess.keyed
          ? [{ ...t, error: t.error ? "The worker could not check this release." : "" }]
          : [],
    );
  } else if (isMessage(message, ui.GetOverviewResponseSchema)) {
    message.workers = message.workers.map(project);
  } else if (isMessage(message, ui.OverviewUpdateSchema)) {
    const change = message.change;

    if (change.case === "worker") change.value = project(change.value);

    if ((change.case === "mobileSnapshot" || change.case === "computerSnapshot") && change.value.overview) {
      const overview = change.value.overview;
      overview.workers = overview.workers.map(project);
    }
  }
}

export function safeOverview(value: ui.GetOverviewResponse): ui.GetOverviewResponse {
  // Explicit allowlist: public picker/update metadata only; provider config and credentials never enter mirrors.
  return create(ui.GetOverviewResponseSchema, {
    lastUsedAgent: value.lastUsedAgent,
    mirrorInstanceIds: value.mirrorInstanceIds,
    workers: value.workers.map((w) => ({
      id: w.id,
      name: w.name,
      hostname: w.hostname,
      homeDirectory: w.homeDirectory,
      os: w.os,
      version: w.version,
      online: w.online,
      providers: w.providers.map((provider) => ({
        provider: provider.provider,
        available: provider.available,
        version: provider.version,
        detail: provider.provider === Provider.ACP ? publicAcpDetail(provider.available) : provider.detail,
      })),
      profiles: w.profiles.map(pickerProfile),
      lastSeenAt: w.lastSeenAt,
      revokedAt: w.revokedAt,
      arch: w.arch,
      configVersion: w.configVersion,
      appliedVersion: w.appliedVersion,
      cliUpdateCheckMinutes: w.cliUpdateCheckMinutes,
      effectiveCliUpdateCheckMinutes: w.effectiveCliUpdateCheckMinutes,
      cliUpdatesCheckedAt: w.cliUpdatesCheckedAt,
      cliUpdatesNextCheckAt: w.cliUpdatesNextCheckAt,
      cliTools: w.cliTools.map((t) => linkedCliTool(t, { keyed: false, upgradeOnly: true })),
      agentTools: w.agentTools.map((item) => ({
        tool: item.tool && withoutDeviceInventory(item.tool),
        enabled: item.enabled,
        action: item.action,
        blockedReason: item.blockedReason,
        // Installation output is live UI state and must not become durable mirror history.
      })),
      providerInstances: w.providerInstances.map(pickerInstance),
      worktrees: w.worktrees,
      projectSources: w.projectSources,
      cloneProgress: w.cloneProgress,
      workspaceCopy: w.workspaceCopy,
      cliImport: w.cliImport,
      branchSwitch: w.branchSwitch,
      gitStatus: w.gitStatus,
      threadOverlap: w.threadOverlap,
      branchStash: w.branchStash,
      workspaceBranchSwitch: w.workspaceBranchSwitch,
    })),
    projects: value.projects,
  });
}

/** Fill public fields omitted by an older publisher from the last successful read of the same home. */
export function enrichMirroredWorker(worker: ui.Worker, known: ui.Worker, live: boolean): void {
  worker.providers = known.providers;
  worker.providerInstances = known.providerInstances;
  const newerConfig = known.configVersion > worker.configVersion;
  const sameConfig = known.configVersion === worker.configVersion;

  if (
    newerConfig ||
    (sameConfig &&
      known.appliedVersion >= worker.appliedVersion &&
      (live || !worker.profiles.length || known.appliedVersion > worker.appliedVersion))
  ) {
    worker.profiles = known.profiles;
    worker.appliedVersion = known.appliedVersion;
  }

  if (newerConfig) {
    worker.configVersion = known.configVersion;
    worker.cliUpdateCheckMinutes = known.cliUpdateCheckMinutes;
    worker.effectiveCliUpdateCheckMinutes = known.effectiveCliUpdateCheckMinutes;
    worker.cliUpdatesCheckedAt = known.cliUpdatesCheckedAt;
    worker.cliUpdatesNextCheckAt = known.cliUpdatesNextCheckAt;
    worker.cliTools = known.cliTools;
  }

  if (!live) return;

  if (sameConfig) {
    // The mirror omits ACP install authority. Only a current live response can restore it.
    worker.cliTools = [
      ...worker.cliTools.filter((i) => i.tool?.provider !== Provider.ACP && i.tool?.provider !== Provider.ANTIGRAVITY),
      ...known.cliTools.filter((i) => i.tool?.provider === Provider.ACP || i.tool?.provider === Provider.ANTIGRAVITY),
    ];
  }

  if (!worker.agentTools.length) worker.agentTools = known.agentTools;
  else
    for (const item of worker.agentTools) {
      const current = known.agentTools.find((candidate) => candidate.tool?.tool === item.tool?.tool);

      if (item.tool?.install?.installId && item.tool.install.installId === current?.tool?.install?.installId)
        item.log = current.log;
    }
}

export async function mirrorThreadSnapshot(
  hostContext: ThreadMirror,
  one: (name: string, request: Message) => Promise<Message>,
  owner: string,
  id: string,
  cursor = "",
): Promise<ui.ThreadUpdate["change"] | undefined> {
  try {
    const value = linkedMessage(
      ui.ThreadUpdateSchema,
      await one("WatchThread", create(ui.WatchThreadRequestSchema, { threadId: id, mirrorCursor: cursor })),
    ).change;

    if (value.case !== "snapshot" && value.case !== "delta")
      throw new ConnectError("Missing thread snapshot", Code.Internal);
    const snapshot = value.case === "snapshot" ? value.value : value.value.snapshot;

    if (!snapshot?.thread || snapshot.thread.deletedAt) return undefined;
    snapshot.secrets = [];
    snapshot.schedules = [];

    if (value.case === "delta") return value;

    // Live UI snapshots cap diagnostics at 200; durable mirrors retain the whole timeline.
    const notices = await hostContext.store.query<{
      seq: string;
      turn_id: string | null;
      payload: string;
      occurred_at: Date;
    }>(
      `SELECT CAST(e.seq AS TEXT) AS seq,e.turn_id,CAST(e.payload AS TEXT) AS payload,e.occurred_at
          FROM thread_events e JOIN threads t ON t.id=e.thread_id WHERE e.thread_id=$1 AND t.owner_user_id=$2
          AND e.kind='notice' ORDER BY e.seq`,
      [id, owner],
    );

    snapshot.notices = notices.flatMap((row) => {
      const event = fromJsonString(ThreadEventSchema, row.payload);

      return event.body.case === "notice"
        ? [
            create(ui.ThreadNoticeSchema, {
              seq: BigInt(row.seq),
              turnId: row.turn_id ?? "",
              notice: event.body.value,
              occurredAt: timestampFromDate(new Date(row.occurred_at)),
            }),
          ]
        : [];
    });

    return value;
  } catch (error) {
    if (error instanceof ConnectError && error.code === Code.NotFound) return undefined;
    throw error;
  }
}
