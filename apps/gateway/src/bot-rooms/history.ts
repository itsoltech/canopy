import { Effect } from "effect";
import { roomJobAuthority, transaction, invalid, type RoomSql, type JobRow } from "./access.ts";
import { savedSnapshot } from "./discussion.ts";
import { readRoomEntryMaterials } from "./room-materials.ts";
import { inheritRoomMaterialReads, roomMaterialReadsCurrent } from "./room-material-access.ts";

/** All context reconstruction and tool reads use the same immutable assignment boundary. */
export function roomJobVisibleEntries(sql: RoomSql, id: string) {
  return sql`SELECT e.* FROM bot_room_jobs j JOIN bot_room_entries e ON e.room_id=j.room_id AND e.epoch=j.epoch
 WHERE j.id=${id} AND ((j.role!='synthesis' AND e.seq<=j.through_seq) OR (j.role='synthesis' AND
  (e.id=j.discussion_id OR EXISTS (SELECT 1 FROM bot_room_snapshots s,json_each(s.sources) item WHERE
  s.discussion_id=j.discussion_id AND s.revision=j.snapshot_revision AND item.value->>'entryId'=e.id
  AND CAST(item.value->>'revision' AS INTEGER)=e.revision))))`;
}

export interface RoomHistoryEntry {
  id: string;
  seq: bigint;
  author: string;
  text: string;
  workId?: string;
  kind: string;
  quoteId?: string;
  revision: number;
  createdAt: string;
  materialIds: string[];
}

function packet(sql: RoomSql, owner: string, j: JobRow, offset?: number) {
  return Effect.gen(function* () {
    const rows = yield* sql<{
      id: string;
      cursor: string;
      text: string;
      author_bot_id: string | null;
      work_id: string | null;
      kind: string;
      revision: number;
      quote_entry_id: string | null;
      created_at: string;
    }>`
    SELECT id,cast(seq AS TEXT) AS cursor,text,author_bot_id,work_id,kind,revision,quote_entry_id,created_at FROM (${roomJobVisibleEntries(sql, j.id)})
    ORDER BY ${offset === undefined ? sql`seq DESC` : sql`seq ASC`} LIMIT 81 OFFSET ${offset ?? 0}`;

    const history: RoomHistoryEntry[] = [];
    const sources: string[] = [];
    let chars = 0;

    for (const row of rows) {
      if (history.length >= 80 || (chars + row.text.length > 100_000 && history.length && j.role !== "synthesis"))
        break;

      const entry: RoomHistoryEntry = {
        text: row.text,
        materialIds: [],
        id: row.id,
        seq: BigInt(row.cursor),
        author: row.author_bot_id ?? (row.kind === "workspace_report" ? "gateway" : "owner"),
        kind: row.kind,
        revision: row.revision,
        createdAt: row.created_at,
      };

      if (row.quote_entry_id) entry.quoteId = row.quote_entry_id;

      if (row.work_id && !(yield* roomMaterialReadsCurrent(sql, owner, row.work_id))) {
        entry.text = "[Source material is no longer available.]";
        history.push(entry);
        continue;
      }

      chars += row.text.length;
      const materials = yield* readRoomEntryMaterials(sql, owner, j.room_id, j.epoch, row.id);
      const final = row.kind === "result" || row.kind === "correction";

      if (row.work_id) sources.push(row.work_id);

      if (final && row.work_id) entry.workId = row.work_id;
      entry.materialIds = materials.filter((m) => !m.revoked).map((m) => m.id);
      history.push(entry);
    }

    yield* inheritRoomMaterialReads(sql, owner, j.id, sources);
    let prompt = j.prompt;

    if (history.length < rows.length) prompt += "\nEarlier room messages were omitted from this packet.";

    if (j.role === "synthesis") {
      const snapshot = yield* savedSnapshot(sql, j.discussion_id, j.snapshot_revision);
      prompt +=
        "\nSynthesize the attached snapshot, attribute opinions and explain disagreements. Missing contributors: " +
        JSON.stringify(snapshot.missing);
    }

    return { history: offset === undefined ? history.reverse() : history, prompt, more: history.length < rows.length };
  });
}

export function jobHistory(sql: RoomSql, owner: string, j: JobRow) {
  return packet(sql, owner, j).pipe(Effect.map(({ history, prompt }) => ({ history, prompt })));
}

export function readRoomHistoryPage(owner: string, id: string, offset: number) {
  return transaction((sql) =>
    Effect.gen(function* () {
      if (!Number.isSafeInteger(offset) || offset < 0) return yield* invalid("Invalid group history offset.");
      const { j } = yield* roomJobAuthority(sql, owner, id);
      const { history, more } = yield* packet(sql, owner, j, offset);

      if (!(yield* roomMaterialReadsCurrent(sql, owner, id))) return yield* invalid("Group material access changed.");

      return { entries: history, next_offset: more ? offset + history.length : null };
    }),
  );
}
