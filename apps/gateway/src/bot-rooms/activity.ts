import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { replyStreamKey } from "../bots/harness-items.ts";
import { databaseNow } from "../store/storage-sql.ts";
import type { RoomSql } from "./access.ts";

/** Latest gateway-handled room action of a run. Kept in the run projection, which resets at its outcome. */
const roomActionKey = "room:action";
const readingRoom = "reading_room";
const readingTools = new Set(["read_room_history", "read_room_material"]);

/** Reply text supersedes the latest room action. Later silence reads as thinking. */
export function settleRoomAction(items: Record<string, string | null>) {
  if (Object.hasOwn(items, replyStreamKey)) delete items[roomActionKey];
}

/** Record a room read that the gateway has just served to this running assignment. */
export function noteRoomAction(sql: RoomSql, owner: string, jobId: string, tool: string) {
  if (!readingTools.has(tool)) return Effect.void;

  return sql`UPDATE bot_room_harness_runs SET items=json_set(items,${`$."${roomActionKey}"`},${readingRoom})
    WHERE job_id=${jobId} AND outcome IS NULL AND EXISTS (SELECT 1 FROM bot_room_jobs j JOIN bot_rooms r ON r.id=j.room_id
      WHERE j.id=bot_room_harness_runs.job_id AND j.status='running' AND r.owner_user_id=${owner})`.pipe(Effect.asVoid);
}

interface ActivityRow {
  id: string;
  accepted: number;
  present: number;
  asking: number;
  writing: number;
  action: string | null;
  thread: number;
}

function stage(row: ActivityRow) {
  const activity = ui.BotRoomActivity;

  if (!row.accepted || !row.present) return activity.WAITING_FOR_WORKER;

  if (row.asking) return activity.WAITING_FOR_YOU;

  if (row.writing) return activity.WRITING;

  // An active workspace turn outlasts any earlier room read.
  if (row.thread) return activity.WORKSPACE_THREAD;

  return row.action === readingRoom ? activity.READING_ROOM : activity.THINKING;
}

/**
 * Stages of running assignments in the room's current epoch, keyed by assignment ID. Omit `jobIds`
 * for every running assignment. IDs of other rooms, owners, epochs or statuses are left out.
 */
export function roomJobActivities(sql: RoomSql, owner: string, roomId: string, jobIds?: readonly string[]) {
  if (jobIds?.length === 0) return Effect.succeed(new Map<string, ui.BotRoomActivity>());
  const ids = JSON.stringify(jobIds ?? []);

  return sql<ActivityRow>`SELECT j.id,
    coalesce(c.status='completed',0) AS accepted,
    coalesce(l.bot_presence_until>${databaseNow(sql)},0) AS present,
    coalesce(h.items->CAST(${replyStreamKey} AS TEXT) IS NOT NULL,0) AS writing,
    h.items->>CAST(${roomActionKey} AS TEXT) AS action,
    j.role='consult' AND EXISTS (SELECT 1 FROM bot_room_entries q WHERE q.room_id=r.id AND q.epoch=r.epoch
      AND q.seq>j.through_seq AND q.work_id=j.id AND q.kind='question_to_owner'
      AND NOT EXISTS (SELECT 1 FROM bot_room_entries a WHERE a.room_id=q.room_id AND a.epoch=q.epoch AND a.seq>q.seq
        AND a.quote_entry_id=q.id AND a.kind='note' AND a.author_bot_id IS NULL)) AS asking,
    EXISTS (SELECT 1 FROM bot_room_thread_delegations d JOIN threads t ON t.id=d.thread_id AND t.owner_user_id=r.owner_user_id
      JOIN turns u ON u.id=d.turn_id AND u.thread_id=t.id
      WHERE d.job_id=j.id AND NOT d.settled AND u.status IN ('queued','running')) AS thread
    FROM bot_rooms r JOIN bot_room_jobs j ON j.room_id=r.id AND j.epoch=r.epoch
    LEFT JOIN bot_room_harness_runs h ON h.job_id=j.id AND h.outcome IS NULL
    LEFT JOIN worker_commands c ON c.id=h.command_id AND c.worker_id=h.worker_id
    LEFT JOIN worker_connections l ON l.worker_id=h.worker_id
    WHERE r.id=${roomId} AND r.owner_user_id=${owner} AND j.status='running'
      AND (${jobIds === undefined ? 1 : 0}=1 OR j.id IN (SELECT value FROM json_each(${ids})))
    ORDER BY j.rowid`.pipe(Effect.map((rows) => new Map(rows.map((row) => [row.id, stage(row)]))));
}
