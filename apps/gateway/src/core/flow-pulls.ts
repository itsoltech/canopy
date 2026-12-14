import { createHash } from "node:crypto";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import { emptyEvent, type FlowEvent, type PullTrigger } from "@canopy/domain/automations";
import { Option, Schema } from "effect";
import { ProjectPullRequestList } from "../github/project-pr-list.ts";
import { prPageSize } from "../github/project-pr-query.ts";
import type { GatewayCore } from "./core.ts";

const batchSize = 10;
const windowSize = 2 * prPageSize;

type Snapshot = Awaited<ReturnType<ProjectPullRequestList["automationSnapshot"]>>;

type Pull = Snapshot["items"][number];

type EventKind = PullTrigger["event"];

const cursorSchema = Schema.Struct({
  binding: Schema.String,
  sources: Schema.Array(Schema.Tuple([Schema.String, Schema.Number])),
  rows: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
  pending: Schema.Array(Schema.String),
});

const readCursor = Schema.decodeUnknownOption(Schema.fromJsonString(cursorSchema));

function fingerprint(value: string) {
  return createHash("sha256").update(value).digest("base64url");
}

function pullEvent(event: EventKind, row: Pull): FlowEvent {
  return {
    ...emptyEvent(event),
    provider: "github",
    key: "#" + row.number,
    repository: row.repositoryName,
    title: row.title,
    url: row.url,
    status: row.state,
    state: row.state,
    author: row.author,
    assignee: row.assignees.join(", "),
    checks: row.checksState,
    review: row.reviewDecision,
    reviewers: row.requestedReviewers.map((r) => r.label).join(", "),
    branch: row.branch,
  };
}

function version(event: EventKind, row: Pull) {
  switch (event) {
    case "checksFailed":
    case "checksPassed":
      return row.checksState === "error" ? "failure" : row.checksState;
    case "approved":
    case "changesRequested":
      return row.reviewDecision;
    case "reviewRequested":
      return row.requestedReviewers
        .map(({ kind, key }) => fingerprint(kind + ":" + key))
        .sort()
        .join(",");
    case "opened":
    case "reopened":
      return row.state === "draft" ? "open" : row.state;
    default:
      return row.state;
  }
}

function matches(event: EventKind, before: string | undefined, after: string) {
  if (before === after) return false;

  switch (event) {
    case "opened":
      return before === undefined && after === "open";
    case "closed":
    case "merged":
      return after === event;
    case "reopened":
      return before === "closed" && after === "open";
    case "ready":
      return before === "draft" && after === "open";
    case "checksFailed":
      return after === "failure";
    case "checksPassed":
      return after === "success";
    case "approved":
      return after === "approved";
    case "changesRequested":
      return after === "changes_requested";
    case "reviewRequested": {
      const previous = new Set(before?.split(","));

      return !!after && after.split(",").some((key) => !previous.has(key));
    }
  }
}

function metadataField(event: EventKind) {
  switch (event) {
    case "approved":
    case "changesRequested":
      return "review_decision";
    case "checksFailed":
    case "checksPassed":
      return "checks_state";
    case "reviewRequested":
      return "requested_reviewers";
    default:
      return "";
  }
}

// Zero denotes a complete source, including an empty repository. Only the native
// two-page cap proves a full window ordered by most recent update.
function coverage({ items, sources }: Snapshot, trigger: PullTrigger) {
  if (!sources.length) return "No GitHub repository for this project. Check its workspaces and GitHub access.";
  const incomplete = "Canopy couldn’t load the full pull request list. It retries automatically.";
  const boundaries = new Map<string, number>();
  const bySource = Map.groupBy(items, (row) => row.sourceId);

  for (const { status, accessKind } of sources) {
    if (!status || status.stale || status.refreshing) return incomplete;

    const { state, diagnostics, sourceId } = status;
    const rows = bySource.get(sourceId) ?? [];

    if (state === "ready" && !diagnostics.length) {
      boundaries.set(sourceId, 0);
    } else if (
      accessKind === "native" &&
      state === "partial" &&
      diagnostics.length === 1 &&
      diagnostics[0]?.reason === "page_limit" &&
      rows.length === windowSize &&
      rows.every((row) => Number.isFinite(row.createdAt))
    ) {
      const updates = rows.flatMap((row) => (row.updatedAt ? [timestampMs(row.updatedAt)] : []));

      if (updates.length !== windowSize) return incomplete;
      boundaries.set(sourceId, Math.min(...updates));
    } else {
      return status.detail ? status.detail + " Check the source in Pull requests." : incomplete;
    }
  }

  const field = metadataField(trigger.event);

  for (const row of items) {
    if (!boundaries.has(row.sourceId) || !row.workspaces.some((w) => w.projectId === trigger.projectId.toLowerCase()))
      return incomplete;

    if (field && row.unknownFields.includes(field))
      return "Some pull requests lack the details for this trigger. Check the source in Pull requests.";
  }

  return boundaries;
}

function changes(
  event: EventKind,
  binding: string,
  previous: typeof cursorSchema.Type | undefined,
  sources: Map<string, number>,
  items: Pull[],
) {
  const priorSources = new Map(previous?.sources);
  const versions = new Map(previous?.rows);
  const rows = new Map<string, string>();
  const current = new Map<string, Pull>();
  const queue = new Set(previous?.pending);
  let missed = false;

  // Drain older matches before newly observed changes. Only the authorized
  // snapshot supplies event data, even for matches deferred by the batch limit.
  for (const row of items.reverse()) {
    // Match the list's repository-level deduplication when native and MCP coverage overlaps.
    const id = fingerprint(row.repositoryName.toLowerCase() + "#" + row.number);
    const before = versions.get(id);
    const after = version(event, row);
    current.set(id, row);
    rows.set(id, after);

    const boundary = priorSources.get(row.sourceId);

    if ((boundary === undefined || before !== after) && queue.delete(id)) missed = true;

    if (boundary === undefined) continue;

    // An older PR can return to the window after an edit. It is new only if
    // created strictly after the previous window's oldest update.
    if (before === undefined && boundary && !(row.createdAt && row.createdAt > boundary)) continue;

    if (matches(event, before, after)) queue.add(id);
  }

  const events: FlowEvent[] = [];
  const pending: string[] = [];

  for (const id of queue) {
    const row = current.get(id);

    if (!row) missed = true;
    else if (events.length < batchSize) {
      const sourceKey = JSON.stringify([row.repositoryKey || row.repositoryName.toLowerCase(), row.number]);
      events.push({ ...pullEvent(event, row), sourceKey });
    } else pending.push(id);
  }

  const notes = [];

  if (missed) notes.push("Some pending pull requests changed or left the list. Review them in Pull requests.");

  if (pending.length) notes.push("Canopy checks the remaining pull requests on the next run.");

  if ([...sources.values()].some(Boolean))
    notes.push(`Watching the ${windowSize} most recently updated pull requests in larger repositories.`);

  return {
    events,
    cursor: JSON.stringify({ binding, sources: [...sources], rows: [...rows], pending }),
    status: notes.join(" ") || "Watching for pull request changes",
  };
}

export function createFlowPulls(core: GatewayCore) {
  const { owner, prs } = core.github.accounts;
  const list = new ProjectPullRequestList(prs, core.connectors.connectReadAccount.bind(core.connectors), 8_000);

  return {
    dispose: () => list.stop(),
    async samples(trigger: PullTrigger, signal: AbortSignal, limit: number) {
      const snapshot = await list.automationSnapshot(trigger.projectId.toLowerCase(), signal);

      if (!(coverage(snapshot, trigger) instanceof Map)) return;

      return snapshot.items.slice(0, limit).map((row) => pullEvent(trigger.event, row));
    },
    async poll(trigger: PullTrigger, cursor: string, since: string, signal: AbortSignal) {
      signal.throwIfAborted();
      const unchanged = (status: string) => ({ cursor, events: Array<FlowEvent>(), status });
      const binding = JSON.stringify([owner, trigger.projectId, trigger.event, since]);
      const previous = cursor ? Option.getOrUndefined(readCursor(cursor)) : undefined;

      if (!trigger.projectId || !Number.isFinite(Date.parse(since)) || (cursor && previous?.binding !== binding))
        return unchanged("Canopy couldn’t resume pull request checks. Turn this automation off and on again.");

      const snapshot = await list.automationSnapshot(trigger.projectId.toLowerCase(), signal).catch(() => undefined);
      signal.throwIfAborted();

      if (!snapshot) return unchanged("Canopy couldn’t read pull requests. Check the project’s GitHub access.");
      const sources = coverage(snapshot, trigger);

      if (!(sources instanceof Map)) return unchanged(sources);

      return changes(trigger.event, binding, previous, sources, snapshot.items);
    },
  };
}
