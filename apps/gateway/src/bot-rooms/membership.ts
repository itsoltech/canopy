import { Effect } from "effect";
import { invalid, normalizedIds, requireRoomMembers, room, uuid, type RoomRow, type RoomSql } from "./access.ts";

export const maxRoomMembers = 32;

export function roomSettings(
  sql: RoomSql,
  owner: string,
  input: { name: string; memberBotIds: readonly string[]; leadBotId?: string | undefined },
) {
  return Effect.gen(function* () {
    const ids = normalizedIds(input.memberBotIds);
    const name = input.name.trim();
    const lead = input.leadBotId?.toLowerCase() || null;

    if (!name || name.length > 128 || !ids.length || ids.length > maxRoomMembers || (lead && !ids.includes(lead)))
      return yield* invalid("Choose a group name and up to 32 members, including the default lead.");

    yield* requireRoomMembers(sql, owner, ids);

    return { ids, name, lead };
  });
}

function installMembers(sql: RoomSql, r: RoomRow, ids: readonly string[]) {
  return Effect.forEach(
    ids,
    (bot) => sql`INSERT INTO bot_room_members(id,room_id,epoch,bot_id,name)
  SELECT ${uuid()},${r.id},${r.epoch},id,coalesce(configuration->>'name','Bot') FROM bots WHERE id=${bot} AND owner_user_id=${r.owner_user_id}`,
    { discard: true },
  );
}

export function rotateRoom(sql: RoomSql, r: RoomRow, ids: readonly string[], archive: boolean) {
  return Effect.gen(function* () {
    yield* sql`UPDATE bot_room_discussions SET status='stopped' WHERE room_id=${r.id} AND epoch=${r.epoch}
     AND status IN ('collecting','synthesizing')`;
    yield* sql`UPDATE bot_room_jobs SET status='cancelled',detail='Group membership changed.' WHERE room_id=${r.id} AND epoch=${r.epoch}
     AND status IN ('running','queued','checking')`;
    yield* sql`UPDATE bot_rooms SET epoch=epoch+1,archived=${archive} WHERE id=${r.id}`;
    const next = { ...r, epoch: r.epoch + 1 };
    yield* installMembers(sql, next, ids);

    return next;
  });
}

export function insertRoom(
  sql: RoomSql,
  owner: string,
  input: { name: string; memberBotIds: readonly string[]; leadBotId?: string | undefined },
) {
  return Effect.gen(function* () {
    const { ids, name, lead } = yield* roomSettings(sql, owner, input);
    const id = uuid();
    yield* sql`INSERT INTO bot_rooms(id,owner_user_id,name,lead_bot_id) VALUES(${id},${owner},${name},${lead})`;
    yield* installMembers(sql, yield* room(sql, owner, id), ids);

    return id;
  });
}
