import { Effect } from "effect";
import { invalid, requestReceipt, type JobRow, type RoomRow, type RoomSql } from "./access.ts";
import { addEntry, linkedOwnerAnswer } from "./discussion.ts";

const normalize = (value: string) => value.trim().normalize().toLowerCase();

// Only a whole, direct invitation to exactly this set can skip the owner's confirmation.
// Other languages and more complex requests use the linked question in the same conversation.
function directInvitation(question: string, references: readonly string[], actor: string) {
  let text = normalize(question);
  const address = "@" + normalize(actor);

  if (text.startsWith(address) && /^[,\s]/u.test(text.slice(address.length)))
    text = text.slice(address.length).replace(/^[,\s]+/u, "");

  const request =
    /^(?:(?:please\s+)?(?:add|invite)|(?:proszę[, ]+)?(?:dodaj|zaproś))\s+(?:(?:bots?|bota|boty)\s+)?(.+?)(?:\s+(?:to (?:this|the) (?:group|chat)|do (?:tej grupy|grupy|pokoju)))?[.!]?$/u.exec(
      text,
    );

  if (!request) return false;

  const names = request[1]!
    .split(/\s*,\s*(?:(?:and|i|oraz)\s+)?|\s+(?:and|i|oraz|&)\s+/u)
    .map((item) => normalize(item).replace(/^@/u, ""));

  const requested = new Set(names);
  const proposed = new Set(references.map(normalize));

  return requested.size === proposed.size && names.every((name) => proposed.has(name));
}

interface Invitation {
  job: JobRow;
  actorName: string;
  callId: string;
  question: string;
  references: readonly string[];
  additions: readonly { id: string; name: string }[];
}

export function confirmInvitation(sql: RoomSql, r: RoomRow, input: Invitation) {
  return Effect.gen(function* () {
    const receipt = yield* requestReceipt(
      sql,
      r.owner_user_id,
      `confirm_invite:${input.job.id}`,
      input.callId,
      JSON.stringify([r.epoch, input.references, input.additions]),
    );

    if (receipt.prior) {
      const answer = yield* linkedOwnerAnswer(sql, r, input.job, receipt.prior.result_id);

      if (!answer) return { pending_entry_id: receipt.prior.result_id };

      if (!/^(?:yes|tak)[.!]?$/iu.test(answer.text.trim()))
        return yield* invalid("The owner did not confirm the invitation.");

      return;
    }

    if (directInvitation(input.question, input.references, input.actorName)) return;

    const prior = yield* sql`SELECT 1 FROM bot_room_entries WHERE work_id=${input.job.id} AND kind='question_to_owner'`;

    if (prior.length) return yield* invalid("An invitation has already been proposed for this assignment.");

    const references = new Set(input.references.map(normalize));

    const labels = input.additions.map((bot) =>
      references.has(bot.id) ? `${JSON.stringify(bot.name)} (${bot.id})` : JSON.stringify(bot.name),
    );

    const entry = yield* addEntry(sql, r, {
      discussionId: input.job.discussion_id,
      kind: "question_to_owner",
      text: `Invite ${labels.join(", ")} to this group? Active replies will stop, and the bots will start with a fresh history. Reply yes to confirm.`,
      authorId: input.job.bot_id,
      workId: input.job.id,
      quoteId: input.job.discussion_id,
    });

    yield* receipt.save(r.id, entry.id);

    return { pending_entry_id: entry.id };
  });
}
