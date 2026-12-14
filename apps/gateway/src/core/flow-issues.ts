import { createHash } from "node:crypto";
import { create } from "@bufbuild/protobuf";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import { connectors } from "@canopy/contracts";
import { emptyEvent, type FlowEvent, type IssueTrigger } from "@canopy/domain/automations";
import { Option, Schema } from "effect";
import type { OwnerIssueList } from "../connectors/issue-list.ts";
import type { GatewayCore } from "./core.ts";
import { createOwnerIssueList } from "./owner-issue-list.ts";

const batchSize = 10;
const creationHistory = 1500;

const decodeCursor = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      binding: Schema.String,
      since: Schema.Number,
      rows: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
      pending: Schema.Array(Schema.String),
    }),
  ),
);

type Issue = connectors.IssueListItem;

type EventKind = IssueTrigger["event"];

function fingerprint(value: string) {
  return createHash("sha256").update(value).digest("base64url");
}

// Keep only the information needed for this trigger. A cursor must never supply an event payload.
function version(event: EventKind, row: Issue) {
  switch (event) {
    case "created":
      return row.createdAt ? String(timestampMs(row.createdAt)) : "";
    case "closed":
    case "reopened":
      return row.state;
    case "titleChanged":
      return fingerprint(row.title);
    case "statusChanged":
      return fingerprint(row.status);
    case "priorityChanged":
      return row.priority ? fingerprint(row.priority) : "";
    case "unassigned":
    case "assigned": {
      const person = row.assigneeKey || row.assigneeLabel;

      return person ? fingerprint(person) : "";
    }

    case "updated":
      return fingerprint(
        JSON.stringify([
          row.updatedAt && timestampMs(row.updatedAt),
          row.title,
          row.description,
          row.state,
          row.status,
          row.priority,
          row.assigneeKey || row.assigneeLabel,
        ]),
      );
  }
}

function matches(event: EventKind, since: number, before: string | undefined, after: string) {
  // A newly visible issue may have moved into the project or come from a newly granted account.
  // Only an explicit creation time can prove a creation, including between activation and the first read.
  if (event === "created") return before === undefined && after !== "" && Number(after) > since;

  if (before === undefined || before === after) return false;

  switch (event) {
    case "closed":
      return before === "open" && after === "closed";
    case "reopened":
      return before === "closed" && after === "open";
    case "unassigned":
      return !!before && !after;
    case "assigned":
      return !!after;
    case "priorityChanged":
      return !!before && !!after;
    case "titleChanged":
    case "statusChanged":
    case "updated":
      return true;
  }
}

// Remember creations even when an issue leaves the project and later returns. Move the
// lower time bound only when the history fills, so late results and equal dates can still match.
function trimCreations(rows: Map<string, string>, pending: readonly string[], since: number) {
  if (rows.size <= creationHistory) return since;
  const keep = new Set(pending);
  const oldest = [...rows].filter(([key]) => !keep.has(key)).sort((a, b) => Number(a[1]) - Number(b[1]));
  let through = since;

  for (const [id, at] of oldest) {
    if (rows.size <= creationHistory) break;
    rows.delete(id);
    through = Math.max(through, Number(at));
  }

  return through;
}

function issueEvent(trigger: IssueTrigger, row: Issue): FlowEvent {
  return {
    ...emptyEvent(trigger.event),
    priority: row.priority,
    provider: trigger.provider,
    key: row.key,
    title: row.title,
    url: row.url,
    status: row.status,
    state: row.state,
    author: row.authorLabel || row.authorKey,
    assignee: row.assigneeLabel || row.assigneeKey,
    repository: row.repositoryName,
    description: row.description,
  };
}

function readProblem(sources: connectors.IssueSourceStatus[]) {
  if (!sources.length) return "No issue source for this project. Check its workspaces and tracker access.";

  for (const { status } of sources) {
    if (status?.state === "ready" && !status.stale && !status.refreshing && !status.diagnostics.length) continue;

    if (status?.detail) return `${status.detail} Check the source in Issues.`;

    return "Canopy couldn’t load the full issue list. It retries automatically.";
  }

  return "";
}

async function snapshot(
  list: OwnerIssueList,
  owner: string,
  trigger: IssueTrigger,
  signal: AbortSignal,
  limit = Infinity,
) {
  const projectId = trigger.projectId.toLowerCase();
  const items: Issue[] = [];
  let cursor = "";

  do {
    signal.throwIfAborted();

    const request = create(connectors.ListIssuesRequestSchema, {
      projectId,
      provider: trigger.provider,
      state: "all",
      limit: 100,
      cursor,
      refresh: !cursor,
    });

    const page = await list.list(owner, async () => projectId, request, signal);
    const problem = readProblem(page.sources);

    if (problem) return { items: [], problem };

    for (const row of page.items) {
      if (
        row.source?.provider === trigger.provider &&
        row.workspaces.some(
          (match) => match.sourceId === row.source?.sourceId && match.workspace?.projectId === projectId,
        )
      ) {
        items.push(row);

        if (items.length >= limit) return { items, problem: "" };
      }
    }

    cursor = page.nextCursor;
  } while (cursor);

  return { items, problem: "" };
}

function pollChanges(
  trigger: IssueTrigger,
  binding: string,
  since: number,
  items: Issue[],
  previous: ReadonlyMap<string, string>,
  pending: readonly string[],
) {
  const rows = new Map(trigger.event === "created" ? previous : []);
  const current = new Map<string, Issue>();
  const queue = new Set(pending);
  const { event } = trigger;
  let missed = false;
  let missingDate = false;

  // The list is newest first. Process older changes first so a busy source cannot starve the backlog.
  for (const row of items.reverse()) {
    const id = fingerprint(row.canonicalKey);
    const before = previous.get(id);
    const after = version(event, row);

    if (event !== "created" || Number(after) > since) rows.set(id, after);
    current.set(id, row);

    if (queue.has(id) && before !== after) {
      queue.delete(id);
      missed = true;
    }

    if (event === "created" && !row.createdAt) missingDate = true;

    if (matches(event, since, before, after)) queue.add(id);
  }

  const events: FlowEvent[] = [];
  const remaining: string[] = [];

  for (const id of queue) {
    const row = current.get(id);

    if (!row) missed = true;
    else if (events.length < batchSize) events.push({ ...issueEvent(trigger, row), sourceKey: row.canonicalKey });
    else remaining.push(id);
  }

  const notes = [];

  if (missed) notes.push("Some pending issues changed or left the list. Review them in Issues.");

  if (missingDate) notes.push("Canopy skips issues without a creation date. Check the source in Issues.");

  if (remaining.length) notes.push("Canopy checks the remaining issues on the next run.");

  const through = event === "created" ? trimCreations(rows, remaining, since) : since;

  return {
    cursor: JSON.stringify({ binding, since: through, rows: [...rows], pending: remaining }),
    events,
    status: notes.join(" ") || "Watching for issue changes",
  };
}

export function createFlowIssues(core: GatewayCore) {
  const list = createOwnerIssueList(core, { projectOnly: true, foregroundMs: 8_000 });
  const owner = core.github.accounts.owner;

  return {
    dispose: () => list.dispose(),
    async samples(trigger: IssueTrigger, signal: AbortSignal, limit: number) {
      const { items, problem } = await snapshot(list, owner, trigger, signal, limit);

      if (problem) return;

      return items.map((row) => issueEvent(trigger, row));
    },
    async poll(trigger: IssueTrigger, cursor: string, since: string, signal: AbortSignal) {
      signal.throwIfAborted();
      const unchanged = (status: string) => ({ cursor, events: Array<FlowEvent>(), status });
      const binding = fingerprint(JSON.stringify([owner, trigger.provider, trigger.projectId, trigger.event, since]));
      const previous = cursor ? Option.getOrUndefined(decodeCursor(cursor)) : undefined;
      const activated = previous?.since ?? Date.parse(since);

      if (!trigger.projectId || !Number.isFinite(activated) || (cursor && previous?.binding !== binding))
        return unchanged("Canopy couldn’t resume issue checks. Turn this automation off and on again.");

      const { items, problem } = await snapshot(list, owner, trigger, signal).catch(() => {
        signal.throwIfAborted();

        return { items: [], problem: "Canopy couldn’t read issues. Check the project’s tracker access." };
      });

      signal.throwIfAborted();

      if (problem) return unchanged(problem);

      return pollChanges(trigger, binding, activated, items, new Map(previous?.rows), previous?.pending ?? []);
    },
  };
}
