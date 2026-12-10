import { Effect } from "effect";
import { isSqlite } from "../store/storage-sql.ts";
import { isUuid } from "../store/uuid.ts";
import {
  audience,
  idsFromJson,
  invalid,
  jobById,
  requestReceipt,
  room,
  roomJobAuthority,
  transaction,
  type RoomSql,
} from "./access.ts";
import { addEntry } from "./discussion.ts";
import { confirmInvitation } from "./invitation.ts";
import { insertRoom, maxRoomMembers, rotateRoom } from "./membership.ts";
import { roomMaterialReadsCurrent } from "./room-material-access.ts";

interface Candidate {
  id: string;
  name: string;
}

function resolveMembers(sql: RoomSql, owner: string, references: readonly string[]) {
  return Effect.gen(function* () {
    if (
      !references.length ||
      references.length > maxRoomMembers ||
      references.some((ref) => !ref.trim() || ref.length > 128)
    )
      return yield* invalid("Choose between 1 and 32 bots by exact name or ID.");

    const available = yield* sql<Candidate>`SELECT id,coalesce(configuration->>'name','Bot') AS name FROM bots
      WHERE owner_user_id=${owner} AND archived_at IS NULL AND deleted_at IS NULL AND moved_to IS NULL`;

    const selected = new Map<string, Candidate>();

    for (const reference of references) {
      const key = reference.trim().normalize().toLowerCase();

      const matches = isUuid(key)
        ? available.filter((bot) => bot.id.toLowerCase() === key)
        : available.filter((bot) => bot.name.normalize().toLowerCase() === key);

      if (matches.length !== 1) return yield* invalid("Choose an active bot by its exact name or a unique bot ID.");
      const bot = matches[0]!;
      selected.set(bot.id, bot);
    }

    return [...selected.values()];
  });
}

function memberCount(sql: RoomSql, groupId: string, epoch: number) {
  return sql<{
    total: number;
  }>`SELECT count(*) AS total FROM bot_room_members WHERE room_id=${groupId} AND epoch=${epoch}`.pipe(
    Effect.map(([row]) => row!.total),
  );
}

export function createGroupForBot(
  owner: string,
  input: { name: string; members: readonly string[]; requestId: string },
) {
  return transaction((sql) =>
    Effect.gen(function* () {
      if (!isSqlite(sql)) return yield* invalid("This gateway does not support bot groups.");
      const name = input.name.trim();

      const receipt = yield* requestReceipt(
        sql,
        owner,
        "bot_create",
        input.requestId,
        JSON.stringify([name, input.members]),
      );

      if (receipt.prior) {
        const id = receipt.prior.room_id;

        return { group_id: id, name, member_count: yield* memberCount(sql, id, 1) };
      }

      const selected = yield* resolveMembers(sql, owner, input.members);
      const id = yield* insertRoom(sql, owner, { name, memberBotIds: selected.map((bot) => bot.id) });
      yield* receipt.save(id, id);

      return { group_id: id, name, member_count: selected.length };
    }),
  );
}

// Match whole names and IDs in the owner's current question. Other entries and material are outside this authority.
function namedInQuestion(question: string, reference: string) {
  const literal = reference
    .trim()
    .normalize()
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const word = "[\\p{L}\\p{M}\\p{N}_-]";

  return new RegExp(`(?<!${word})${literal}(?!${word})`, "iu").test(question.normalize());
}

export function addMembersForJob(owner: string, jobId: string, references: readonly string[], callId: string) {
  return transaction((sql) =>
    Effect.gen(function* () {
      const receipt = yield* requestReceipt(sql, owner, `bot_invite:${jobId}`, callId, JSON.stringify(references));

      if (receipt.prior) {
        const j = yield* jobById(sql, owner, jobId);
        const r = yield* room(sql, owner, j.room_id);
        const changed = receipt.prior.result_id !== j.id;

        if (r.archived || r.epoch !== j.epoch + Number(changed)) return yield* invalid("Group membership changed.");
        const current = yield* audience(sql, owner, r);
        const before = yield* memberCount(sql, r.id, j.epoch);

        return { group_id: r.id, member_count: current.length, added_count: current.length - before };
      }

      const { r, group, j, d } = yield* roomJobAuthority(sql, owner, jobId);

      const addressed =
        j.role === "opinion"
          ? idsFromJson(d.recipient_ids).includes(j.bot_id)
          : j.role === "lead" && d.lead_bot_id === j.bot_id;

      if (!addressed || d.status !== "collecting" || Date.now() >= d.deadline_ms)
        return yield* invalid("Only a bot answering the owner's current question can invite members.");

      const [question] = yield* sql<{ text: string }>`SELECT text FROM bot_room_entries WHERE id=${d.id}
        AND room_id=${r.id} AND epoch=${r.epoch} AND kind='question' AND author_bot_id IS NULL`;

      if (!question || !(yield* roomMaterialReadsCurrent(sql, owner, jobId)))
        return yield* invalid("The group request changed.");

      if (references.some((ref) => ref.length > 128 || !namedInQuestion(question.text, ref)))
        return yield* invalid("Use only the exact names or IDs given in the owner's current request.");

      const selected = yield* resolveMembers(sql, owner, references);
      const ids = group.map((member) => member.bot_id);
      const added = selected.filter((bot) => !ids.includes(bot.id));
      const total = ids.length + added.length;

      if (total > maxRoomMembers) return yield* invalid("A group can have up to 32 members.");
      let resultId = j.id;

      if (added.length) {
        const actor = group.find((m) => m.id === j.membership_id)!;

        const pending = yield* confirmInvitation(sql, r, {
          job: j,
          actorName: actor.name,
          callId,
          question: question.text,
          references,
          additions: added,
        });

        if (pending) return pending;
        const next = yield* rotateRoom(sql, r, [...ids, ...added.map((bot) => bot.id)], false);

        const entry = yield* addEntry(sql, next, {
          kind: "membership_change",
          authorId: j.bot_id,
          text: `Added ${added.map((bot) => bot.name).join(", ")} to the group.`,
        });

        resultId = entry.id;
      }

      yield* receipt.save(r.id, resultId);

      return { group_id: r.id, member_count: total, added_count: added.length };
    }),
  );
}
