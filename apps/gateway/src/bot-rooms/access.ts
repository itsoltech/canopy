import { createHash } from "node:crypto";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { readBotProjectIds, projectInBotScope } from "../bots/project-scope.ts";
import { Invalid, NotFound, one } from "../store/errors.ts";
import { botThreadConnection } from "../store/module-access.ts";

export type RoomSql = SqlClient.SqlClient;

export const invalid = (message: string) => Effect.fail(new Invalid(message));
export const uuid = () => Bun.randomUUIDv7();
export const idsFromJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.String)));

export const refsFromJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        entryId: Schema.String,
        revision: Schema.Number,
      }),
    ),
  ),
);

export const normalizedIds = (ids: readonly string[]) => [...new Set(ids.map((id) => id.toLowerCase()))];

export function transaction<A, E, R>(body: (sql: RoomSql) => Effect.Effect<A, E, R>) {
  return SqlClient.SqlClient.use((sql) => sql.withTransaction(body(sql)));
}

export interface RoomRow {
  id: string;
  project_id: string;
  epoch: number;
  name: string;
  archived: number;
  lead_bot_id: string | null;
}

export interface MemberRow {
  id: string;
  bot_id: string;
  name: string;
}

export interface DiscussionRow {
  id: string;
  room_id: string;
  mode: string;
  epoch: number;
  lead_bot_id: string | null;
  status: string;
  workspace_id: string | null;
  deadline_ms: number;
  snapshot_revision: number;
  recipient_ids: string;
}

export type RoomRole = "opinion" | "lead" | "consult" | "synthesis";

export interface JobRow {
  id: string;
  discussion_id: string;
  room_id: string;
  epoch: number;
  membership_id: string;
  bot_id: string;
  role: RoomRole;
  prompt: string;
  through_seq: string;
  snapshot_revision: number;
  entry_id: string | null;
  status: string;
  detail: string;
}

export function room(sql: RoomSql, owner: string, id: string) {
  return sql<
    RoomRow & { sequence: string }
  >`SELECT r.*,CAST(r.last_seq AS TEXT) AS sequence FROM bot_rooms r JOIN projects p ON p.id=r.project_id AND p.owner_user_id=r.owner_user_id
 WHERE r.id=${id} AND r.owner_user_id=${owner} AND NOT p.config_deleted`.pipe(
    Effect.flatMap((rows) => one(rows, "Room")),
  );
}

export function activeProject(sql: RoomSql, owner: string, id: string) {
  return sql`SELECT id FROM projects WHERE id=${id} AND owner_user_id=${owner} AND NOT config_deleted AND archived_at IS NULL
 AND kind='project' AND ${botThreadConnection(sql, owner)}`.pipe(Effect.flatMap((rows) => one(rows, "Project")));
}

export function members(sql: RoomSql, r: RoomRow) {
  return sql<MemberRow>`SELECT m.id,m.bot_id,coalesce(b.configuration->>'name',m.name) AS name FROM bot_room_members m
 LEFT JOIN bots b ON b.id=m.bot_id WHERE m.room_id=${r.id} AND m.epoch=${r.epoch} ORDER BY m.rowid`;
}

export function memberGrant(sql: RoomSql, owner: string, project: string, id: string) {
  return readBotProjectIds(sql, owner, id).pipe(
    Effect.flatMap((scope) =>
      projectInBotScope(scope, project) ? Effect.void : invalid("A room member no longer has access to the project."),
    ),
  );
}

export function writableRoom(sql: RoomSql, owner: string, id: string, epoch: number) {
  return Effect.gen(function* () {
    const r = yield* room(sql, owner, id);

    if (r.archived || r.epoch !== epoch)
      return yield* invalid("The room is archived or its members have changed. Reload the room.");
    yield* activeProject(sql, owner, r.project_id);

    return r;
  });
}

export function audience(sql: RoomSql, owner: string, r: RoomRow) {
  return Effect.gen(function* () {
    const group = yield* members(sql, r);

    for (const member of group) yield* memberGrant(sql, owner, r.project_id, member.bot_id);

    return group;
  });
}

export function discussion(sql: RoomSql, r: RoomRow, id: string) {
  return sql<DiscussionRow>`SELECT * FROM bot_room_discussions WHERE id=${id} AND room_id=${r.id} AND epoch=${r.epoch}`.pipe(
    Effect.flatMap((rows) => one(rows, "Discussion")),
  );
}

export function jobById(sql: RoomSql, owner: string, id: string) {
  return sql<
    JobRow & { through_seq_text: string }
  >`SELECT j.*,CAST(j.through_seq AS TEXT) AS through_seq_text FROM bot_room_jobs j
 JOIN bot_rooms r ON r.id=j.room_id WHERE j.id=${id} AND r.owner_user_id=${owner}`.pipe(
    Effect.flatMap((rows) => one(rows, "Assignment")),
    Effect.map((j) => ({ ...j, through_seq: String(j.through_seq_text) })),
  );
}

export function jobScope(sql: RoomSql, owner: string, j: JobRow) {
  return Effect.gen(function* () {
    const r = yield* writableRoom(sql, owner, j.room_id, j.epoch);
    const group = yield* audience(sql, owner, r);

    if (!group.some((m) => m.id === j.membership_id && m.bot_id === j.bot_id))
      return yield* invalid("Room membership changed.");
    const d = yield* discussion(sql, r, j.discussion_id);

    if (d.status === "stopped") return yield* invalid("The discussion was stopped.");

    return { r, group, d };
  });
}

export function roomJobAuthority(sql: RoomSql, owner: string, id: string) {
  return Effect.gen(function* () {
    const j = yield* jobById(sql, owner, id);

    if (j.status !== "running") return yield* invalid("This assignment is no longer running.");

    return { ...(yield* jobScope(sql, owner, j)), j };
  });
}

export function requestReceipt(sql: RoomSql, owner: string, operation: string, key: string, payload: string) {
  return Effect.gen(function* () {
    if (!key.trim() || key.length > 256) return yield* invalid("A request identifier is required.");
    const digest = createHash("sha256").update(payload).digest("hex");

    const [prior] = yield* sql<{ room_id: string; result_id: string; digest: string }>`SELECT * FROM bot_room_requests
    WHERE owner_user_id=${owner} AND operation=${operation} AND request_id=${key}`;

    if (prior && prior.digest !== digest)
      return yield* invalid("This request identifier already has different content.");

    return {
      prior,
      save: (roomId: string, resultId: string) => sql`INSERT INTO bot_room_requests
    (owner_user_id,operation,request_id,digest,room_id,result_id) VALUES(${owner},${operation},${key},${digest},${roomId},${resultId})`,
    };
  });
}

export function isDenied(error: Error) {
  return error instanceof Invalid || error instanceof NotFound;
}
