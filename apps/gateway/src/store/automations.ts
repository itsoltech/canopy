import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { canonicalTime, jsonRows } from "../sql-values.ts";
import { Invalid, NotFound } from "./errors.ts";
import { isSqlite } from "./storage-sql.ts";
import { withSqlTransaction } from "./transaction.ts";

const flowLimit = 100;
const historyLimit = 25;

interface FlowDefinition {
  id: string;
  revision: number;
  name: string;
  enabled: boolean;
  graphJson: string;
}

export interface FlowRow extends FlowDefinition {
  status: string;
  nextRunAt: string;
  cursor: string;
  stateVersion: number;
  runs: {
    id: string;
    startedAt: string;
    event: string;
    status: string;
    detail: string;
    threadIds: string[];
  }[];
}

type StoredFlow = Omit<FlowRow, "enabled"> & { enabled: number };

const missing = () => new NotFound("Automation not found. Refresh the list.");
const scheduledTime = (time: string) => (time ? canonicalTime(time) : "");

function readFlows(owner: string, filter?: { id: string } | { now: string }) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    if (!isSqlite(sql)) return [];

    const selection = !filter
      ? sql`ORDER BY f.name COLLATE NOCASE,f.id LIMIT ${flowLimit}`
      : "id" in filter
        ? sql`AND f.id=${filter.id}`
        : sql`AND f.enabled=1 AND f.next_run_at<>'' AND f.next_run_at<=${canonicalTime(filter.now)}
              ORDER BY f.next_run_at,f.id LIMIT 10`;

    const rows = yield* sql<StoredFlow>`
      SELECT f.id,f.revision,f.name,f.enabled,f.graph_json AS graphJson,f.status,
        f.next_run_at AS nextRunAt,f.cursor,f.state_version AS stateVersion,
        (SELECT json_group_array(json_object(
          'id',r.id,'startedAt',r.started_at,'event',r.event,'status',r.status,
          'detail',r.detail,'threadIds',json(r.thread_ids)) ORDER BY r.sequence DESC)
         FROM automation_runs r WHERE r.owner_user_id=f.owner_user_id AND r.flow_id=f.id) AS runs
      FROM automation_flows f WHERE f.owner_user_id=${owner} ${selection}`.pipe(Effect.map(jsonRows(sql, "runs")));

    return rows.map((row): FlowRow => ({ ...row, enabled: Boolean(row.enabled) }));
  });
}

export function listFlows(owner: string) {
  return readFlows(owner);
}

export function dueFlows(owner: string, now: string) {
  return readFlows(owner, { now });
}

export function getFlow(owner: string, id: string) {
  return Effect.gen(function* () {
    const [flow] = yield* readFlows(owner, { id });

    if (!flow) return yield* Effect.fail(missing());

    return flow;
  });
}

const automationDatabase = SqlClient.SqlClient.use((sql) =>
  isSqlite(sql)
    ? Effect.succeed(sql)
    : Effect.fail(new Invalid("Automations require SQLite. Migrate the gateway to SQLite.")),
);

function revisionConflict(sql: SqlClient.SqlClient, owner: string, id: string) {
  return Effect.gen(function* () {
    const [flow] = yield* sql`SELECT id FROM automation_flows WHERE owner_user_id=${owner} AND id=${id}`;

    return yield* Effect.fail(flow ? new Invalid("This automation changed. Reload it and try again.") : missing());
  });
}

export function saveFlow(owner: string, input: FlowDefinition, reset: boolean, nextRunAt: string) {
  return withSqlTransaction(
    Effect.gen(function* () {
      const sql = yield* automationDatabase;
      const { id, revision, name, enabled, graphJson } = input;

      if (!id) {
        if (revision !== 0)
          return yield* Effect.fail(new Invalid("This automation has no ID. Reload it and try again."));

        const created = Bun.randomUUIDv7();

        const inserted = yield* sql`
          INSERT INTO automation_flows(owner_user_id,id,name,enabled,graph_json,next_run_at)
          SELECT ${owner},${created},${name},${enabled},${graphJson},${scheduledTime(nextRunAt)}
          WHERE (SELECT count(*) FROM automation_flows WHERE owner_user_id=${owner})<${flowLimit}
          RETURNING id`;

        if (!inserted.length)
          return yield* Effect.fail(new Invalid(`You have ${flowLimit} automations. Delete one to add another.`));

        return created;
      }

      // A poll may have advanced the schedule since the editor loaded this revision.
      const state = reset ? sql`,cursor='',status='',next_run_at=${scheduledTime(nextRunAt)}` : sql``;

      const updated = yield* sql<{ id: string }>`
        UPDATE automation_flows SET name=${name},enabled=${enabled},graph_json=${graphJson},
          revision=revision+1 ${state}
        WHERE owner_user_id=${owner} AND id=${id} AND revision=${revision} RETURNING id`;

      if (!updated[0]) return yield* revisionConflict(sql, owner, id);

      return updated[0].id;
    }),
  );
}

export function deleteFlow(owner: string, id: string, revision: number) {
  return withSqlTransaction(
    Effect.gen(function* () {
      const sql = yield* automationDatabase;

      const deleted = yield* sql`DELETE FROM automation_flows
        WHERE owner_user_id=${owner} AND id=${id} AND revision=${revision} RETURNING id`;

      if (!deleted.length) return yield* revisionConflict(sql, owner, id);
    }),
  );
}

export function claimFlow(
  owner: string,
  id: string,
  revision: number,
  stateVersion: number,
  cursor: string,
  nextRunAt: string,
  status: string,
  events: string[],
) {
  return withSqlTransaction(
    Effect.gen(function* () {
      const sql = yield* automationDatabase;

      const claimed = yield* sql`
        UPDATE automation_flows SET cursor=${cursor},next_run_at=${scheduledTime(nextRunAt)},
          status=${status},state_version=state_version+1
        WHERE owner_user_id=${owner} AND id=${id} AND revision=${revision} AND state_version=${stateVersion}
        RETURNING id`;

      if (!claimed.length) return;

      const ids: string[] = [];

      for (const event of events) {
        const runId = Bun.randomUUIDv7();
        yield* sql`INSERT INTO automation_runs(id,owner_user_id,flow_id,event) VALUES(${runId},${owner},${id},${event})`;
        ids.push(runId);
      }

      return ids;
    }),
  );
}

function trimHistory(sql: SqlClient.SqlClient, owner: string, flowId: string) {
  return sql`DELETE FROM automation_runs WHERE sequence IN (
    SELECT sequence FROM automation_runs WHERE owner_user_id=${owner} AND flow_id=${flowId}
      AND status<>'Running' ORDER BY sequence DESC LIMIT -1 OFFSET ${historyLimit})`;
}

export function finishFlowRun(
  owner: string,
  flowId: string,
  runId: string,
  status: string,
  detail: string,
  threadIds: string[],
) {
  return withSqlTransaction(
    Effect.gen(function* () {
      const sql = yield* automationDatabase;
      const run = sql`owner_user_id=${owner} AND flow_id=${flowId} AND id=${runId}`;

      const finished = yield* sql`UPDATE automation_runs
        SET status=${status},detail=${detail},thread_ids=${JSON.stringify(threadIds)}
        WHERE ${run} AND status='Running' RETURNING id`;

      if (!finished.length) {
        const [existing] = yield* sql`SELECT id FROM automation_runs WHERE ${run}`;

        if (!existing) return yield* Effect.fail(new NotFound("Run not found. Refresh the automation."));

        return yield* Effect.fail(new Invalid("This run already ended. Refresh the automation."));
      }

      yield* trimHistory(sql, owner, flowId);
    }),
  );
}

export function interruptFlowRuns(owner: string) {
  return withSqlTransaction(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      if (!isSqlite(sql)) return;

      const interrupted = yield* sql<{ flow_id: string }>`UPDATE automation_runs
        SET status='Interrupted' WHERE owner_user_id=${owner} AND status='Running' RETURNING flow_id`;

      for (const id of new Set(interrupted.map((row) => row.flow_id))) yield* trimHistory(sql, owner, id);
    }),
  );
}
