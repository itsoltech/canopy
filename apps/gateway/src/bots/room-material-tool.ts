import { Effect, Option, Schema } from "effect";
import type { SqlClient } from "effect/sql";
import type { JsonObject, JsonValue } from "@canopy/domain";
import { roomJobAuthority } from "../bot-rooms/access.ts";
import { roomMaterialReadsCurrent } from "../bot-rooms/room-material-access.ts";
import { roomJobVisibleEntries } from "../bot-rooms/history.ts";
import { currentRoomMaterial, type RoomMaterialRow } from "../bot-rooms/room-materials.ts";
import { materialUnavailable } from "../bot-rooms/room-material-source.ts";
import { Invalid } from "../store/errors.ts";
import type { ToolSpec } from "./types.ts";

const PAGE = 24 * 1024;

const parseRead = Schema.decodeUnknownOption(
  Schema.Struct({
    material_id: Schema.String.check(Schema.isUUID()),
    offset: Schema.optionalKey(
      Schema.Number.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(0),
        Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
      ),
    ),
  }),
  { onExcessProperty: "error" },
);

export const roomMaterialTool: ToolSpec = {
  source: "platform",
  name: "read_room_material",
  readOnly: true,
  description:
    "Read an explicitly shared room material using its material_id from room history. A receipt contains only its published fields. File pages give text or base64 and next_offset in bytes; use that offset for the next page.",
  parameters: {
    type: "object",
    properties: { material_id: { type: "string" }, offset: { type: "integer", minimum: 0 } },
    required: ["material_id"],
    additionalProperties: false,
  },
};

/** Each page is authorized at the worker result handoff and records its report dependency before returning content. */
export function readRoomMaterial(
  sql: SqlClient.SqlClient,
  owner: string,
  job: string,
  callId: string,
  args: JsonObject,
) {
  return sql.withTransaction(
    Effect.gen(function* () {
      const input = Option.getOrUndefined(parseRead(args));

      if (!input || !callId)
        return yield* Effect.fail(new Invalid("Use the room material ID and an optional byte offset."));
      yield* roomJobAuthority(sql, owner, job);

      if (!(yield* roomMaterialReadsCurrent(sql, owner, job))) return yield* Effect.fail(materialUnavailable());

      const [row] = yield* sql<RoomMaterialRow>`SELECT m.* FROM room_materials m JOIN bot_room_jobs j
      ON j.room_id=m.room_id AND j.epoch=m.epoch JOIN bot_rooms r ON r.id=m.room_id AND r.epoch=j.epoch
      WHERE j.id=${job} AND j.status='running' AND r.owner_user_id=${owner} AND m.id=${input.material_id.toLowerCase()}
        AND m.revoked_at IS NULL AND m.entry_id IN (SELECT id FROM (${roomJobVisibleEntries(sql, job)}))`;

      const current = row && (yield* currentRoomMaterial(sql, owner, row));

      if (!row || !current) return yield* Effect.fail(materialUnavailable());
      yield* sql`INSERT OR IGNORE INTO room_material_reads(job_id,material_id) VALUES(${job},${row.id})`;

      const base = { material_id: row.id, source_revision: row.source_revision, kind: row.kind };

      if (row.kind === "operation") {
        if (input.offset !== undefined) return yield* Effect.fail(new Invalid("A receipt has no byte offset."));

        return { ...base, fields: current.preview } satisfies JsonValue;
      }

      const offset = input.offset ?? 0;

      const [file] = yield* sql<{
        data: Uint8Array;
        mime: string;
        size: number;
        name: string;
      }>`SELECT coalesce(substr(b.data,${offset + 1},${PAGE + 3}),x'') AS data,
      a.size_bytes AS size,a.mime_type AS mime,a.name FROM attachments a JOIN blobs b ON b.sha256=a.sha256
      WHERE a.id=${row.source_id} AND a.owner_user_id=${owner} AND b.data IS NOT NULL AND a.size_bytes>=${offset}`;

      if (!file) return yield* Effect.fail(new Invalid("This file page is unavailable."));

      let bytes = file.data.subarray(0, PAGE);
      let text: string | undefined;

      if (/^(text\/|application\/(?:json|xml|javascript)(?:;|$))/i.test(file.mime)) {
        // Preserve whole UTF-8 characters across page boundaries. Invalid text remains readable as binary data.
        let end = bytes.length;

        while (end > 0 && end < file.data.length && (file.data[end]! & 0xc0) === 0x80 && bytes.length - end < 3) end--;

        try {
          text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(file.data.subarray(0, end));
          bytes = file.data.subarray(0, end);
        } catch {
          // A non-text page, or an offset inside a code point.
        }
      }

      const next = offset + bytes.length;

      return {
        ...base,
        name: file.name,
        mime_type: file.mime,
        size_bytes: file.size,
        offset,
        next_offset: next < file.size ? next : null,
        ...(text === undefined
          ? { encoding: "base64", data: Buffer.from(bytes).toString("base64") }
          : { encoding: "utf8", text }),
      } satisfies JsonValue;
    }),
  );
}
