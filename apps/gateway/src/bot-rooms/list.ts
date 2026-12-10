import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { transaction, type RoomRow, type MemberRow } from "./access.ts";
import { roomSummary } from "./views.ts";

interface ListedRoom extends RoomRow {
  preview: string | null;
  author_bot_id: string | null;
  created_at: string | null;
  kind: string | null;
}

export function listBotRooms(owner: string, req: ui.ListBotRoomsRequest) {
  // Older clients request rooms for a single project. Groups do not appear in those project lists.
  if (req.projectId) return Effect.succeed(create(ui.ListBotRoomsResponseSchema));

  return transaction((sql) =>
    Effect.gen(function* () {
      const rows = yield* sql<ListedRoom>`SELECT r.*, substr(e.text,1,160) AS preview, e.author_bot_id,
        e.created_at, e.kind FROM bot_rooms r
        LEFT JOIN bot_room_entries e ON e.room_id=r.id AND e.epoch=r.epoch AND e.seq=r.last_seq
        WHERE r.owner_user_id=${owner}
        AND (NOT r.archived OR ${req.includeArchived})
        ORDER BY r.name COLLATE NOCASE,r.id`;

      const byRoom = new Map<string, MemberRow[]>();

      if (rows.length) {
        const ids = JSON.stringify(rows.map((r) => r.id));

        const group = yield* sql<MemberRow & { room_id: string }>`SELECT m.room_id,m.id,m.bot_id,
          coalesce(b.configuration->>'name',m.name) AS name FROM bot_room_members m
          JOIN bot_rooms r ON r.id=m.room_id AND r.epoch=m.epoch
          LEFT JOIN bots b ON b.id=m.bot_id AND b.owner_user_id=r.owner_user_id
          WHERE m.room_id IN (SELECT value FROM json_each(${ids})) ORDER BY m.room_id,m.rowid`;

        for (const member of group) {
          const members = byRoom.get(member.room_id);

          if (members) members.push(member);
          else byRoom.set(member.room_id, [member]);
        }
      }

      const rooms = rows.map((row) => {
        const summary = roomSummary(row, byRoom.get(row.id) ?? []);

        if (row.created_at)
          summary.lastMessage = create(ui.BotRoomLastMessageSchema, {
            text: row.preview ?? "",
            authorBotId: row.author_bot_id ?? "",
            createdAt: row.created_at,
            system: row.kind === "workspace_report",
          });

        return summary;
      });

      return create(ui.ListBotRoomsResponseSchema, { rooms, allProjects: true });
    }),
  );
}
