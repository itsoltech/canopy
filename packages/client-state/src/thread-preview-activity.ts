import { Code, ConnectError, type Client } from "@connectrpc/connect";
import { applyThreadUpdate } from "@canopy/domain/thread-snapshot";
import { create } from "@bufbuild/protobuf";
import {
  AgentPreviewTargetSchema,
  type AgentPreviewTarget,
  AgentTool,
  ItemStatus,
  type Item,
  type ui,
} from "@canopy/contracts";

export interface PreviewActivity {
  activity: ui.ThreadAutomationActivity;
  admissionId: string;
  settled: boolean;
}

interface Admission {
  activity: ui.ThreadAutomationActivity;
  start: bigint;
  legacyItem?: string | undefined;
}

interface TurnUse {
  workerId: string;
  /** Completing a newer call can leave an older call running without admitting a new visual source. */
  admissionId: string;
  calls: Map<string, Admission>;
  seen: Set<string>;
  last?: Admission;
  after: bigint;
}

const servers = new Map([
  ["agent_browser", AgentTool.BROWSER],
  ["agent_desktop", AgentTool.DESKTOP],
  ["agent_device", AgentTool.DEVICE],
]);

function remember(ids: Set<string>, id: string, limit: number): void {
  ids.add(id);

  if (ids.size > limit) {
    const oldest = ids.values().next().value;

    if (oldest !== undefined) ids.delete(oldest);
  }
}

function work(item: Item, tool: AgentTool) {
  const content = item.content;

  if (content.case === "toolCall") {
    const { server, name } = content.value;

    if (servers.get(server) === tool) return "visual";

    // The enclosing Codex call can span consecutive visual operations on the same watch.
    if ((!server || server === "functions") && ["exec", "wait", "functions.exec", "functions.wait"].includes(name))
      return undefined;
  }

  switch (content.case) {
    case "userMessage":
    case "agentMessage":
    case "reasoning":
    case undefined:
      return undefined;
    case "backgroundTask":
      return "background";
    default:
      return "other";
  }
}

/** Only a direct native item already in progress can corroborate an older admission. */
function legacyItem(activity: ui.ThreadAutomationActivity, items: ui.TimelineItem[]) {
  const direct = items.filter(
    (entry) =>
      entry.turnId === activity.turnId &&
      !entry.inherited &&
      entry.item?.status === ItemStatus.IN_PROGRESS &&
      work(entry.item, activity.tool) === "visual",
  );

  return direct.length === 1 ? direct[0]?.item?.itemId : undefined;
}

function lastUse(use: TurnUse, snapshot: ui.ThreadSnapshot) {
  const last = use.last;

  if (!last) return;
  let visualRunning = false;
  let otherWork = false;

  for (const entry of snapshot.items) {
    if (entry.inherited || entry.turnId !== last.activity.turnId || !entry.item) continue;
    const kind = work(entry.item, last.activity.tool);
    const running = entry.item.status === ItemStatus.IN_PROGRESS;

    if (kind === "visual" && running && entry.item.itemId === last.legacyItem) visualRunning = true;

    // Work already running when the visual call started is not a switch away from that call.
    if (
      (kind === "other" && running && entry.firstSeq > last.start) ||
      (kind && kind !== "visual" && entry.firstSeq > use.after)
    )
      otherWork = true;
  }

  if (otherWork && !visualRunning) {
    delete use.last;

    return;
  }

  return { activity: last.activity, admissionId: use.admissionId, settled: !visualRunning };
}

/** Only live admissions can open Mini. Their ids are independent of the enclosing harness item. */
export class ThreadPreviewActivity {
  readonly #turns = new Map<string, TurnUse>();
  readonly #ended = new Set<string>();
  current: PreviewActivity | undefined;

  clear(): void {
    this.#turns.clear();
    this.#ended.clear();
    this.current = undefined;
  }

  apply(snapshot: ui.ThreadSnapshot, update: ui.ThreadUpdate, previous?: ui.ThreadSnapshot): void {
    const change = update.change;

    if (previous?.syncCursor && previous.syncCursor.epoch !== snapshot.syncCursor?.epoch) this.clear();

    if (change.case === "automationActivityReset") this.#reset(change.value);
    else if (change.case === "lockedDesktopActivity") {
      // Retire the last unlocked Desktop frame, including a watch still awaiting completion.
      const use = this.#turns.get(change.value.turnId);

      if (!use || use.workerId !== change.value.workerId) return;

      for (const [id, call] of use.calls) {
        if (call.activity.tool === AgentTool.DESKTOP) this.#reset(id);
      }

      if (use.last?.activity.tool === AgentTool.DESKTOP) this.#reset(use.last.activity.id);
    } else if (change.case === "event" && change.value.event?.body.case === "turnFinished")
      this.#end(change.value.event.turnId);
    else if (change.case === "automationActivity" || change.case === "automationActivityFinished") {
      const activity = change.value;

      if (snapshot.thread && snapshot.thread.workerId !== activity.workerId) return;
      this.#receive(activity, change.case === "automationActivityFinished", snapshot);
    } else if (snapshot === previous) return;

    if (!this.#turns.size) {
      this.current = undefined;

      return;
    }

    if (change.case === "event" && change.value.event?.body.case === "itemDelta") return;
    const next = this.#selection(snapshot);

    if (
      this.current?.activity !== next?.activity ||
      this.current?.admissionId !== next?.admissionId ||
      this.current?.settled !== next?.settled
    )
      this.current = next;
  }

  #end(id: string): void {
    this.#turns.delete(id);
    remember(this.#ended, id, 4);
  }

  #reset(id: string): void {
    for (const use of this.#turns.values()) {
      if (id) use.calls.delete(id);
      else use.calls.clear();

      if (!id || use.last?.activity.id === id) delete use.last;

      if (!id || use.admissionId === id)
        use.admissionId = Array.from(use.calls.keys()).at(-1) ?? use.last?.activity.id ?? "";
    }
  }

  #receive(activity: ui.ThreadAutomationActivity, finished: boolean, snapshot: ui.ThreadSnapshot): void {
    if (!activity.turnId || !activity.id || !activity.workerId || this.#ended.has(activity.turnId)) return;
    let turn = this.#turns.get(activity.turnId);

    if (!turn || turn.workerId !== activity.workerId) {
      // Admission can reach the client just before its durable turn row.
      if (this.#turns.size >= 4) {
        const oldest = this.#turns.keys().next().value;

        if (oldest !== undefined) this.#turns.delete(oldest);
      }

      turn = {
        workerId: activity.workerId,
        admissionId: "",
        calls: new Map(),
        seen: new Set(),
        after: snapshot.lastSeq,
      };
      this.#turns.set(activity.turnId, turn);
    }

    if (!finished && (turn.seen.has(activity.id) || turn.calls.has(activity.id))) return;
    // A duplicate start, including after an earlier finish, cannot reopen a discarded view.
    remember(turn.seen, activity.id, 256);

    if (finished) {
      const admitted = turn.calls.get(activity.id);

      if (!admitted) return;
      turn.calls.delete(activity.id);
      turn.last = admitted;
    } else {
      const admitted = {
        activity,
        start: snapshot.lastSeq,
        legacyItem: activity.reportsCompletion ? undefined : legacyItem(activity, snapshot.items),
      };

      if (activity.reportsCompletion) turn.calls.set(activity.id, admitted);
      turn.last = admitted;
      turn.admissionId = activity.id;
    }

    turn.after = snapshot.lastSeq;
  }

  #selection(snapshot: ui.ThreadSnapshot) {
    const thread = snapshot.thread;

    if (!thread) return;

    for (const [id, use] of this.#turns) {
      const turn = snapshot.turns.find((entry) => entry.id === id && !entry.inherited);

      if (
        thread.workerId !== use.workerId ||
        thread.archivedAt ||
        thread.deletedAt ||
        thread.status === "archived" ||
        thread.status === "failed"
      ) {
        this.#turns.delete(id);
        continue;
      }

      if (turn && turn.status !== "queued" && turn.status !== "running") {
        this.#end(id);
        continue;
      }

      if (turn?.status !== "running") continue;

      // Active admissions take precedence over parallel shell work and out-of-order completions.
      if (use.calls.size) {
        const active = Array.from(use.calls.values()).at(-1);

        if (active) return { activity: active.activity, admissionId: use.admissionId, settled: false };
      }

      const last = lastUse(use, snapshot);

      if (last) return last;
    }

    return undefined;
  }
}

export interface PreviewSelection {
  id: string;
  tool: AgentTool;
  target?: AgentPreviewTarget;
}

export function previewSelection(activity: ui.ThreadAutomationActivity, nodeId?: string): PreviewSelection | undefined {
  const { id, tool } = activity;

  if (
    (activity.executorWorkerId || activity.deviceLeaseId) &&
    (tool !== AgentTool.DEVICE ||
      nodeId ||
      !activity.executorWorkerId ||
      !activity.deviceLeaseId ||
      !activity.deviceId ||
      !activity.platform)
  )
    return;

  // Desktop follows one verified worker source through scoped snapshots and qualified ref actions.
  if (tool === AgentTool.DESKTOP) return { id, tool };

  const target = create(AgentPreviewTargetSchema, {
    id: activity.target,
    label: activity.app || activity.deviceId || activity.windowId,
    platform: activity.platform,
    deviceId: activity.deviceId,
    deviceWorkerId: activity.executorWorkerId,
    deviceLeaseId: activity.deviceLeaseId,
    windowId: activity.windowId,
    app: activity.app,
  });

  return { id, tool, target };
}

export interface PreviewAdmission extends PreviewActivity {
  nodeId: string;
}

/** Start with a fresh watch on every connection. A snapshot can identify the
 * worker, but only a live admission for the exact turn can select a source. */
export async function* watchPreviewActivity(
  api: Pick<Client<typeof ui.GatewayService>, "watchThread">,
  { threadId, turnId }: { threadId: string; turnId: string },
  signal: AbortSignal,
): AsyncGenerator<PreviewAdmission | undefined> {
  const activity = new ThreadPreviewActivity();
  let snapshot: ui.ThreadSnapshot | undefined;
  let sent: PreviewActivity | undefined;

  for await (const update of api.watchThread(
    { threadId, pageSize: 1, incremental: true, sequence: true },
    { signal, timeoutMs: 0 },
  )) {
    if (signal.aborted) return;

    if (update.syncStatus?.reason) throw new ConnectError("Thread unavailable", Code.Unavailable);
    const previous = snapshot;
    snapshot = applyThreadUpdate(previous, update);
    const thread = snapshot.thread;

    if (thread && thread.id !== threadId) throw new ConnectError("Thread changed", Code.PermissionDenied);

    if (previous?.thread && previous.thread.workerId !== thread?.workerId) activity.clear();

    activity.apply(snapshot, update, previous);
    const next = activity.current?.activity.turnId === turnId ? activity.current : undefined;

    if (previous && sent === next) continue;
    sent = next;

    yield thread && next && next.activity.workerId === thread.workerId ? { ...next, nodeId: thread.nodeId } : undefined;
  }
}

/** Resizing a bot preview keeps the same watch and device lease. Pace the next capture via its ACK.
 * Only IDs survive the delay. Revocation, target updates and cancellation never wait for the timer. */
export function paceBotPreviewAcks(
  signal: AbortSignal,
  smallFps: number,
  send: (previewId: string, frameId: bigint) => void,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = performance.now();
  let latest = 0n;
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });

  return (previewId: string, frameId: bigint, enlarged: boolean) => {
    if (signal.aborted || frameId <= latest) return;
    latest = frameId;
    clearTimeout(timer);

    const acknowledge = () => {
      if (signal.aborted) return;
      last = performance.now();
      send(previewId, frameId);
    };

    const wait = last + 1000 / smallFps - performance.now();

    if (enlarged || wait <= 0) acknowledge();
    else timer = setTimeout(acknowledge, Math.ceil(wait));
  };
}
