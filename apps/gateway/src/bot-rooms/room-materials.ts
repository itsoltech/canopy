import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect, Schema } from "effect";
import type { SqlClient } from "effect/sql";
import { databaseNow } from "../store/storage-sql.ts";
import { Invalid } from "../store/errors.ts";
import { materialUnavailable, resolveRoomMaterial, type RoomMaterialSelector } from "./room-material-source.ts";

export interface RoomMaterialRow {
  id: string;
  room_id: string;
  epoch: number;
  entry_id: string;
  kind: "operation" | "attachment";
  source_id: string;
  source_revision: string;
  fields: string;
  revoked_at: string | null;
}

const decodeFields = Schema.decodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

export function currentRoomMaterial(sql: SqlClient.SqlClient, owner: string, row: RoomMaterialRow) {
  return Effect.gen(function* () {
    if (row.revoked_at !== null) return undefined;

    const source = yield* resolveRoomMaterial(
      sql,
      owner,
      row.room_id,
      row.epoch,
      row.kind === "attachment"
        ? { attachmentId: row.source_id }
        : { operationId: row.source_id, fields: decodeFields(row.fields) },
    );

    return source?.sourceRevision === row.source_revision ? source : undefined;
  });
}

/** The owner sees the exact projection they are authorizing, bound to the displayed room membership epoch. */
export function previewRoomMaterial(
  sql: SqlClient.SqlClient,
  owner: string,
  room: string,
  epoch: number,
  selector: RoomMaterialSelector,
) {
  return sql.withTransaction(
    Effect.gen(function* () {
      const source = yield* resolveRoomMaterial(sql, owner, room, epoch, selector);

      if (!source) return yield* Effect.fail(materialUnavailable());

      return create(ui.BotRoomMaterialPreviewSchema, {
        kind: source.kind,
        label: source.label,
        sourceRevision: source.sourceRevision,
        fields: source.fields,
        previewJson: JSON.stringify(source.preview),
      });
    }),
  );
}

/** The entry and all grants share the caller's owner-post transaction. */
export function shareRoomMaterials(
  sql: SqlClient.SqlClient,
  owner: string,
  room: string,
  epoch: number,
  entry: string,
  materials: readonly RoomMaterialSelector[],
) {
  return Effect.gen(function* () {
    if (!materials.length) return;

    if (materials.length > 16) return yield* Effect.fail(new Invalid("Share up to 16 materials per message."));

    const [post] = yield* sql`SELECT 1 FROM bot_room_entries e JOIN bot_rooms r ON r.id=e.room_id
      WHERE e.id=${entry} AND r.id=${room} AND r.owner_user_id=${owner} AND r.epoch=e.epoch AND e.epoch=${epoch} AND NOT r.archived`;

    if (!post) return yield* Effect.fail(materialUnavailable());

    const seen = new Set<string>();

    for (const selector of materials) {
      const current = yield* resolveRoomMaterial(sql, owner, room, epoch, selector);

      if (!current || current.sourceRevision !== selector.sourceRevision)
        return yield* Effect.fail(
          new Invalid("The group or material changed. Preview the material again before sharing."),
        );
      const key = current.kind + "/" + current.sourceId;

      if (seen.has(key)) return yield* Effect.fail(new Invalid("Choose each material once per message."));
      seen.add(key);
      yield* sql`INSERT INTO room_materials(id,room_id,epoch,entry_id,kind,source_id,source_revision,fields)
        VALUES (${Bun.randomUUIDv7()},${room},${epoch},${entry},${current.kind},${current.sourceId},${current.sourceRevision},${JSON.stringify(current.fields)})`;
    }
  });
}

export function revokeRoomMaterial(sql: SqlClient.SqlClient, owner: string, room: string, epoch: number, id: string) {
  return Effect.gen(function* () {
    const updated = yield* sql`UPDATE room_materials SET revoked_at=coalesce(revoked_at,${databaseNow(sql)})
      WHERE id=${id} AND room_id=${room} AND epoch=${epoch} AND EXISTS (
        SELECT 1 FROM bot_rooms r WHERE r.id=${room} AND r.epoch=${epoch} AND r.owner_user_id=${owner})
      RETURNING id`;

    if (!updated.length) return yield* Effect.fail(materialUnavailable());
  });
}

export function readRoomEntryMaterials(
  sql: SqlClient.SqlClient,
  owner: string,
  room: string,
  epoch: number,
  entry: string,
) {
  return Effect.gen(function* () {
    const records = yield* sql<RoomMaterialRow>`SELECT m.* FROM room_materials m JOIN bot_rooms r ON r.id=m.room_id
      JOIN bot_room_entries e ON e.id=m.entry_id AND e.room_id=r.id AND e.epoch=m.epoch
      WHERE m.room_id=${room} AND m.epoch=${epoch} AND m.entry_id=${entry} AND r.owner_user_id=${owner} ORDER BY m.id`;

    const views: ui.BotRoomMaterial[] = [];

    for (const row of records) {
      const source = yield* currentRoomMaterial(sql, owner, row);
      views.push(
        create(ui.BotRoomMaterialSchema, {
          id: row.id,
          kind: row.kind,
          label: source?.label ?? "Unavailable material",
          sourceRevision: row.source_revision,
          fields: [...decodeFields(row.fields)],
          revoked: !source,
          previewJson: source && JSON.stringify(source.preview),
        }),
      );
    }

    return views;
  });
}
