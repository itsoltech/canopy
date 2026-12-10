import { Effect, Schema } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import { isSqlite, secondsFromNow } from "../store/storage-sql.ts";
import { parseAncestry, type Ancestry } from "./ancestry.ts";
import { readFields, readDeleted } from "./record-query.ts";
import type { ConfigRow, Field } from "./persistence.ts";

export type HistoryRow = Field & {
  id: string;
  kind: string;
  global_id: string;
  field: string;
  node_id: string;
  notice_node_id: string;
  superseded_at: Date;
  secret: boolean;
  ciphertext: Uint8Array | null;
  reason: string;
  ancestry: Ancestry;
};

export type NoticeRow = HistoryRow & {
  node_name: string;
  local_id: string | null;
  item: ConfigRow["fields"] | null;
  current_fields: ConfigRow["fields"] | null;
  current_deleted: Field | null;
};

type StoredHistory = Omit<HistoryRow, "value" | "ancestry" | "superseded_at" | "secret"> & {
  value: string;
  ancestry: string;
  superseded_at: string;
  secret: number;
};

const parseValue = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.MutableJson));

function decodeHistory(row: StoredHistory): HistoryRow {
  return {
    ...row,
    ancestry: parseAncestry(row.ancestry),
    value: parseValue(row.value),
    superseded_at: new Date(row.superseded_at),
    secret: Boolean(row.secret),
  };
}

export function historyRows(sql: SqlClient.SqlClient, where: Statement.Fragment) {
  const query = sql`SELECT * FROM config_history WHERE ${where}`;

  if (!isSqlite(sql)) return sql<HistoryRow>`${query}`;

  return sql<StoredHistory>`${query}`.pipe(Effect.map((rows) => rows.map(decodeHistory)));
}

export function noticeRows(sql: SqlClient.SqlClient, owner: string) {
  const query = sql`SELECT h.*,i.fields AS current_fields,i.deleted AS current_deleted,COALESCE(NULLIF(p.display_name,''),p.name,c.fields->'name'->>'value','Linked computer') AS node_name,
      i.local_id,CASE WHEN h.kind='project_settings' OR (h.kind='worktree_policy' AND h.global_id<>'account') THEN project.fields ELSE i.fields END AS item
    FROM config_history h LEFT JOIN computer_peers p ON p.owner_user_id=h.owner_user_id AND p.node_id=h.notice_node_id
    LEFT JOIN config_items c ON c.owner_user_id=h.owner_user_id AND c.kind='computer' AND c.global_id=h.notice_node_id
    LEFT JOIN config_items i ON i.owner_user_id=h.owner_user_id AND i.kind=h.kind AND i.global_id=h.global_id
    LEFT JOIN config_items project ON project.owner_user_id=h.owner_user_id AND project.kind='project' AND project.global_id=h.global_id
    WHERE h.owner_user_id=${owner} AND h.kind NOT IN ('worker','computer') AND NOT(h.kind='connector' AND h.field='allWorkers')
      AND h.state='open' AND h.superseded_at>${secondsFromNow(sql, -90 * 86400)} ORDER BY h.superseded_at DESC`;

  if (!isSqlite(sql)) return sql<NoticeRow>`${query}`;

  return sql<
    StoredHistory & {
      node_name: string;
      local_id: string | null;
      item: string | null;
      current_fields: string | null;
      current_deleted: string | null;
    }
  >`${query}`.pipe(
    Effect.map((rows) =>
      rows.map((row): NoticeRow => ({
        ...decodeHistory(row),
        node_name: row.node_name,
        local_id: row.local_id,
        item: row.item === null ? null : readFields(row.item),
        current_fields: row.current_fields === null ? null : readFields(row.current_fields),
        current_deleted: row.current_deleted === null ? null : readDeleted(row.current_deleted),
      })),
    ),
  );
}
