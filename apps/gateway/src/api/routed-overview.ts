import { coreBackgroundFailure } from "../core/core-broadcast.ts";
import { detachDatabaseScope } from "../database-runner.ts";
import { create, toBinary, type Message } from "@bufbuild/protobuf";
import { bots, ui } from "@canopy/contracts";
import { qualifyId, REMOTE_BOTS, THREAD_MIRROR } from "@canopy/domain/computers";
import { AsyncChannel } from "@canopy/transport";
import { Code, ConnectError, createHandlerContext, type HandlerContext } from "@connectrpc/connect";
import { linkedCliAccess, type LinkedCliAccess } from "../computers/cli-access.ts";
import { enrichMirroredWorker, pickerProfile, shareAcpOverview } from "../computers/mirror-projection.ts";
import { linkedMessage, methodNamed } from "../computers/remote.ts";
import type { GatewayCore } from "../core/core.ts";
import { linkedFeeds } from "./routed-feeds.ts";
import { refreshComputerUpdates } from "../updates/linked.ts";
import { single, stream, unary, unaryTimeout, withSignal, type Handler } from "./routed-context.ts";
import { localProjectIds } from "./routed-config.ts";
import { forward } from "./routed-home.ts";
import { PEER_BACKOFF_MS, PEER_READ_REFRESH_MS } from "../computers/timing.ts";
import { latestThreadChoices } from "@canopy/domain/new-thread-choices";

/** Other computers' overviews in this one. A shared project is listed once, with every computer's workspaces. */
export function absorb(
  overview: { workers: ui.Worker[]; projects: ui.Project[]; lastUsedAgent?: ui.Thread | undefined },
  others: readonly ui.GetOverviewResponse[],
  global: ReadonlySet<string>,
) {
  overview.lastUsedAgent = latestThreadChoices([
    ...(overview.lastUsedAgent ? [overview.lastUsedAgent] : []),
    ...others.flatMap((other) => (other.lastUsedAgent ? [other.lastUsedAgent] : [])),
  ]);

  for (const other of others) {
    overview.workers.push(...other.workers);

    for (const project of other.projects) {
      if (!global.has(project.id)) {
        overview.projects.push(project);
        continue;
      }

      overview.projects.find((p) => p.id === project.id)?.workspaces.push(...project.workspaces);
    }
  }
}

/** Local projections and last-known responses only. Live peer reads refresh in the background. */
export async function gather<A extends Message>(
  core: GatewayCore,
  name: string,
  request: Message,
  signal: AbortSignal,
  unavailable?: ui.LinkedComputer[],
  refreshing?: ui.LinkedComputer[],
): Promise<A[]> {
  const computers = core.computers;
  const method = methodNamed(name)!;

  if (!computers) return [];
  const nodes = new Set(computers.reachable());

  for (const peer of (await computers.snapshot()).peers) if (!peer.relayOrigin) nodes.add(peer.nodeId);

  const ordered = [...nodes];

  const reachable = new Set(computers.reachable());

  const results = await Promise.allSettled(
    ordered.map(async (nodeId) => {
      const read = async (background: AbortSignal, live = false) => {
        const message = await single<A>(forward(core, nodeId, method, request, background, false, live));

        if (name === "GetOverview") {
          shareAcpOverview(message, linkedCliAccess(computers, nodeId));

          for (const worker of linkedMessage(ui.GetOverviewResponseSchema, message).workers)
            worker.profiles = worker.profiles.map(pickerProfile);
        }

        return message;
      };

      // Serve a successful live list from the bounded cache; read the mirror only while unavailable/loading.
      if (name === "ListThreads" && computers.capabilities(nodeId).includes(THREAD_MIRROR)) {
        const cached = computers.reads.read<A>(
          nodeId,
          method,
          request,
          (background) => read(background, true),
          unaryTimeout(method),
          reachable.has(nodeId),
        );

        if (reachable.has(nodeId) && cached && computers.reads.state(nodeId, method, request) === "fresh")
          return cached;

        return single<A>(forward(core, nodeId, method, request, signal));
      }

      // Committed local projections stay authoritative through reconnects and partial mirror resets.
      if (name === "GetOverview" && computers.capabilities(nodeId).includes(THREAD_MIRROR)) {
        const projection = await single<A>(forward(core, nodeId, method, request, signal));

        // Older mirror publishers omit picker capabilities. Enrich those fields asynchronously.
        const cached = computers.reads.read<A>(
          nodeId,
          method,
          request,
          (background) => read(background, true),
          unaryTimeout(method),
          reachable.has(nodeId),
        );

        const overview = linkedMessage(ui.GetOverviewResponseSchema, projection);

        const knownWorkers = cached && linkedMessage(ui.GetOverviewResponseSchema, cached).workers;
        const live = reachable.has(nodeId) && computers.reads.state(nodeId, method, request) === "fresh";

        for (const worker of overview.workers) {
          const known = knownWorkers?.find((item) => item.id === worker.id);

          if (known) enrichMirroredWorker(worker, known, live);
        }

        shareAcpOverview(projection, linkedCliAccess(computers, nodeId));

        return projection;
      }

      if (name === "ListBots" && computers.capabilities(nodeId).includes(REMOTE_BOTS)) {
        const cached = computers.reads.read<A>(
          nodeId,
          method,
          request,
          (background) => read(background, true),
          unaryTimeout(method),
          reachable.has(nodeId),
        );

        if (reachable.has(nodeId) && cached && computers.reads.state(nodeId, method, request) === "fresh")
          return cached;

        const projection = await single<A>(forward(core, nodeId, method, request, signal));
        const mirrored = linkedMessage(bots.ListBotsResponseSchema, projection);
        const previous = cached && linkedMessage(bots.ListBotsResponseSchema, cached);
        const ids = new Set(mirrored.bots.map((bot) => bot.id));
        mirrored.bots.push(...(previous?.bots.filter((bot) => !ids.has(bot.id)) ?? []));

        return projection;
      }

      const cached = computers.reads.read(nodeId, method, request, read, unaryTimeout(method), reachable.has(nodeId));

      if (cached && name === "GetOverview") shareAcpOverview(cached, linkedCliAccess(computers, nodeId));

      return cached;
    }),
  );

  if (unavailable || refreshing)
    for (const [index, result] of results.entries()) {
      const node = ordered[index]!;
      const absent = !reachable.has(node) || computers.reads.blocked(node);
      const state = computers.reads.state(node, method, request);

      if (!absent && result.status === "fulfilled" && state === "fresh") continue;
      const computer = await computers.computer(node);

      if (computer) {
        computer.unavailableReason = absent
          ? (await computers.unavailable(node)).rawMessage
          : `Waiting for ${computer.displayName || computer.name}. Its bot list may be incomplete.`;
        (absent ? unavailable : refreshing)?.push(computer);
      }
    }

  return results.flatMap((r) => (r.status === "fulfilled" && r.value ? [r.value] : []));
}

/** Takes shared projects out of another computer's update; returns their ids. */
export function splitShared(update: ui.OverviewUpdate, global: ReadonlySet<string>): Set<string> {
  const merged = new Set<string>();
  const change = update.change;

  if (change.case === "project" && global.has(change.value.id)) {
    merged.add(change.value.id);
    update.change = { case: undefined };
  }

  if (change.case === "mobileSnapshot" && change.value.overview) {
    change.value.overview.projects = change.value.overview.projects.filter(
      (p) => !global.has(p.id) || !merged.add(p.id),
    );
  }

  return merged;
}

/** This computer's overview with every reachable computer's workers, projects and workspaces. */
export async function ownOverview(
  core: GatewayCore,
  own: Record<string, Handler>,
  signal: AbortSignal,
): Promise<ui.GetOverviewResponse> {
  const request = create(ui.GetOverviewRequestSchema);

  const context = createHandlerContext({
    requestSignal: signal,
    service: ui.GatewayService,
    method: ui.GatewayService.method.getOverview,
    protocolName: "canopy.link",
    requestMethod: "POST",
    url: "",
    requestHeader: new Headers(),
    responseHeader: new Headers(),
    responseTrailer: new Headers(),
  });

  const [overview, remote] = await Promise.all([
    // SAFETY: The getOverview entry returns the output of the GetOverview descriptor.
    unary(own["getOverview"]!, request, context) as Promise<ui.GetOverviewResponse>,
    gather<ui.GetOverviewResponse>(core, "GetOverview", request, signal),
  ]);

  absorb(overview, remote, await localProjectIds(core));

  return overview;
}

/** What another computer's overview stream adds here: its workers, projects, threads and models. */
function remoteUpdate(
  update: ui.OverviewUpdate,
  nodeId: string,
  cliAccess: LinkedCliAccess,
): ui.OverviewUpdate | undefined {
  shareAcpOverview(update, cliAccess);
  const change = update.change;
  const one = (value: ui.OverviewUpdate["change"]) => create(ui.OverviewUpdateSchema, { change: value });

  switch (change.case) {
    case "gatewayDeparture":
      return one({ case: "gatewayDeparture", value: { ...change.value, nodeId } });
    case "mobileSnapshot":
      for (const worker of change.value.overview?.workers ?? []) worker.profiles = worker.profiles.map(pickerProfile);

      return one({
        case: "computerSnapshot",
        value: create(ui.LinkedComputerSnapshotSchema, {
          nodeId,
          overview: change.value.overview,
          threads: change.value.threads,
        }),
      });
    case "workerRemoved":
      return one({ case: "workerRemoved", value: qualifyId(change.value, nodeId) });
    case "botRemoved":
      return one({ case: "botRemoved", value: qualifyId(change.value, nodeId) });
    case "worker":
      change.value.profiles = change.value.profiles.map(pickerProfile);

      return update;
    case "bot":
    case "thread":
    case "project":
    case "models":
    case "schedule":
      return update;
    default:
      return undefined;
  }
}

/** Older UI clients also receive individual upserts, in order, as the reader consumes the snapshot. */
function* snapshotUpserts(snapshot: ui.LinkedComputerSnapshot): Generator<ui.OverviewUpdate> {
  for (const value of snapshot.overview?.workers ?? [])
    yield create(ui.OverviewUpdateSchema, { change: { case: "worker", value } });

  for (const value of snapshot.overview?.projects ?? [])
    yield create(ui.OverviewUpdateSchema, { change: { case: "project", value } });

  for (const value of snapshot.threads) yield create(ui.OverviewUpdateSchema, { change: { case: "thread", value } });
}

const BURST_MS = 50;

async function addLinkedSnapshot(core: GatewayCore, snapshot: ui.MobileOverviewSnapshot, signal: AbortSignal) {
  if (!snapshot.overview || !core.computers) return;
  const sidebar = create(ui.ListThreadsRequestSchema, { sidebarOnly: true });

  const [overviews, lists] = await Promise.all([
    gather<ui.GetOverviewResponse>(core, "GetOverview", create(ui.GetOverviewRequestSchema), signal),
    gather<ui.ListThreadsResponse>(core, "ListThreads", sidebar, signal),
  ]);

  absorb(snapshot.overview, overviews, await localProjectIds(core));
  snapshot.overview.computers = (await core.computers.snapshot()).peers;

  for (const other of lists) snapshot.threads.push(...other.threads);
}

/**
 * Sends shared projects with every computer's workspaces. A burst (a worker change republishes every project)
 * reads the overview once; if that fails, this computer's own row still goes out.
 */
function sharedProjects(
  core: GatewayCore,
  own: Record<string, Handler>,
  signal: AbortSignal,
  push: (project: ui.Project) => void,
) {
  let pending: Map<string, ui.Project | undefined> | undefined;

  return (ids: Iterable<string>, fallback?: ui.Project) => {
    const batch = pending ?? new Map<string, ui.Project | undefined>();

    for (const id of ids) batch.set(id, fallback ?? batch.get(id));

    if (pending) return;
    pending = batch;

    const publish = async () => {
      pending = undefined;

      const projects = await detachDatabaseScope(() => ownOverview(core, own, signal)).then(
        (overview) => overview.projects,
        () => [],
      );

      if (signal.aborted) return;

      for (const [id, local] of batch) {
        const value = projects.find((p) => p.id === id) ?? local;

        if (value) push(value);
      }
    };

    setTimeout(() => {
      void publish().catch(coreBackgroundFailure(core, "Could not publish shared projects"));
    }, BURST_MS);
  };
}

/** This computer's overview stream, plus a stream from every connected computer and their presence. */
export async function* watchOverview(
  core: GatewayCore,
  own: Record<string, Handler>,
  request: ui.WatchOverviewRequest,
  context: HandlerContext,
): AsyncGenerator<ui.OverviewUpdate> {
  const computers = core.computers;

  if (!computers) {
    // SAFETY: watchOverview is the server-streaming WatchOverview implementation.
    yield* stream(own["watchOverview"]!, request, context) as AsyncIterable<ui.OverviewUpdate>;

    return;
  }

  const out = new AsyncChannel<ui.OverviewUpdate>({
    maxItems: 256,
    maxBytes: 8 * 1024 * 1024,
    sizeOf: (value) => toBinary(ui.OverviewUpdateSchema, value).length,
    overflow: () => new ConnectError("Overview fell behind; reconnect for a snapshot", Code.DataLoss),
  });

  const stop = new AbortController();
  const signal = AbortSignal.any([context.signal, stop.signal]);
  const watchers = new Map<string, AbortController>();
  const revisions = new Map<string, number>();
  const feeds = linkedFeeds(computers, (value) => out.push(value));
  const watchMethod = methodNamed("WatchOverview")!;

  const completedRead = (value: string) =>
    out.push(create(ui.OverviewUpdateSchema, { change: { case: "linkedReadCompleted", value } }));

  const unsubscribeReads = computers.reads.subscribe(completedRead);

  const watch = (nodeId: string) => {
    const controller = new AbortController();
    watchers.set(nodeId, controller);
    void detachDatabaseScope(async () => {
      try {
        const remote = forward(
          core,
          nodeId,
          watchMethod,
          create(ui.WatchOverviewRequestSchema, { includeSnapshot: true }),
          AbortSignal.any([signal, controller.signal]),
        );

        for await (const message of remote) {
          if (signal.aborted || controller.signal.aborted || watchers.get(nodeId) !== controller) break;
          await relayRemote(core, nodeId, message, { feeds, resend, push: (value) => out.push(value) });
        }
      } catch {
        /* the link dropped; its presence change follows */
      } finally {
        if (watchers.get(nodeId) === controller) watchers.delete(nodeId);

        // A new stream to it must announce its feeds again.
        feeds.peer(nodeId, []);

        // Another connection to the same computer may still be up.
        if (!signal.aborted && !controller.signal.aborted)
          setTimeout(sync, computers.reads.blocked(nodeId) ? PEER_BACKOFF_MS : PEER_READ_REFRESH_MS);
      }
    });
  };

  const resend = sharedProjects(core, own, signal, (value) =>
    out.push(create(ui.OverviewUpdateSchema, { change: { case: "project", value } })),
  );

  function sync() {
    if (signal.aborted) return;
    const reachable = new Set(computers!.reachable());

    for (const [nodeId, controller] of watchers)
      if (!reachable.has(nodeId)) {
        controller.abort();
        watchers.delete(nodeId);
      }

    for (const nodeId of reachable) if (!watchers.has(nodeId) && !computers!.reads.blocked(nodeId)) watch(nodeId);
    feeds.update();
  }

  const unsubscribe = computers.subscribe(({ nodeId, removed, botsChanged }) => {
    const revision = (revisions.get(nodeId) ?? 0) + 1;
    revisions.set(nodeId, revision);

    if (botsChanged) completedRead("ListBots");

    if (removed) out.push(create(ui.OverviewUpdateSchema, { change: { case: "computerRemoved", value: nodeId } }));
    else
      void detachDatabaseScope(() => computers.computer(nodeId))
        .then((value) => {
          if (value && !signal.aborted && revisions.get(nodeId) === revision)
            out.push(create(ui.OverviewUpdateSchema, { change: { case: "computer", value } }));
        })
        .catch((cause: unknown) => {
          if (!signal.aborted) coreBackgroundFailure(core, "Could not publish the linked computer overview")(cause);
        });
    sync();
  });

  void detachDatabaseScope(async () => {
    try {
      for await (const message of stream(own["watchOverview"]!, request, withSignal(context, signal))) {
        const update = linkedMessage(ui.OverviewUpdateSchema, message);
        const change = update.change;

        if (change.case === "feeds" && feeds.local(change.value.pushed)) continue;

        // This computer's row of a shared project alone would hide the other computers' workspaces.
        if (
          change.case === "project" &&
          !change.value.archivedAt &&
          (await localProjectIds(core)).has(change.value.id)
        ) {
          resend([change.value.id], change.value);
          continue;
        }

        if (change.case === "mobileSnapshot") await addLinkedSnapshot(core, change.value, signal);

        out.push(update);
      }

      out.close();
    } catch (error) {
      out.close(error);
    }
  });

  sync();

  try {
    for await (const update of out) {
      yield update;

      // The queue holds one byte-accounted snapshot. Expand legacy upserts only as the reader advances.
      if (update.change.case === "computerSnapshot") yield* snapshotUpserts(update.change.value);
    }
  } finally {
    stop.abort();
    unsubscribe();
    unsubscribeReads();

    for (const controller of watchers.values()) controller.abort();
  }
}

/** One message of a linked computer's overview stream, as this stream relays it. */
async function relayRemote(
  core: GatewayCore,
  nodeId: string,
  message: Message,
  to: {
    feeds: ReturnType<typeof linkedFeeds>;
    resend: (ids: Iterable<string>) => void;
    push: (update: ui.OverviewUpdate) => void;
  },
) {
  const update = linkedMessage(ui.OverviewUpdateSchema, message);

  if (update.change.case === "feeds") {
    to.feeds.peer(nodeId, update.change.value.pushed);

    return;
  }

  // Its update center changed: its snapshot here is refreshed, and the settled read notifies clients.
  if (update.change.case === "updatesChanged" || update.change.case === "desktopUpdate")
    refreshComputerUpdates(core, nodeId);

  const merged = splitShared(update, await localProjectIds(core));

  const remote = remoteUpdate(update, nodeId, linkedCliAccess(core.computers, nodeId));

  if (remote) to.push(remote);

  // A shared project is this computer's row: send it again with the other computer's workspaces.
  if (merged.size) to.resend(merged);
}
