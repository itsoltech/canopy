import { createHash } from "node:crypto";
import { Schema } from "effect";
import type { RunBotTurn } from "@canopy/contracts";

const records = Schema.decodeSync(Schema.fromJsonString(Schema.Array(Schema.JsonObject)));
const uuid = Schema.is(Schema.String.check(Schema.isUUID()));

const roomTools = new Set([
  "read_room_history",
  "consult_room_bots",
  "read_room_material",
  "ask_room_owner",
  "add_group_members",
  "delegate_room_thread",
  "request_room_reply",
]);

/** The gateway closes collection at its stored deadline (up to 24h) and can interrupt sooner on Stop. */
export function roomQuestionTimeout(input: RunBotTurn) {
  return input.room && input.tools.some((tool) => tool.name === "ask_room_owner" || tool.name === "add_group_members")
    ? 24 * 60 * 60_000 + 60_000
    : undefined;
}

/** A room command cannot opt into another source's tools, files, memory or native home. */
export function validateRoomTurn(input: RunBotTurn) {
  const room = input.room;

  if (!room) return;

  if (
    ![room.roomId, room.membershipId, room.discussionId].every((id) => uuid(id)) ||
    (room.projectId && !uuid(room.projectId)) ||
    room.workId !== input.turnId ||
    room.epoch < 1 ||
    room.throughSeq < 1n ||
    input.sharedSession ||
    input.conversationId ||
    input.memoryContext ||
    input.files ||
    input.webAccess ||
    input.attachments.length ||
    input.historyAttachments.length ||
    input.tools.some((t) => !roomTools.has(t.name) || t.accountId || t.remoteName)
  )
    throw new Error("Invalid room turn");
}

/** The saved prefix stops at the admitted question. The native answer can appear later in the room. */
export function roomSessionPrefix(input: RunBotTurn, previous?: string) {
  if (!input.room) return;
  const entries = records(input.historyJson);
  const digest = createHash("sha256");
  const [lastWork, prefix] = previous?.split("/") ?? [];
  let from = -1;

  for (const [index, entry] of entries.entries()) {
    digest.update(JSON.stringify(entry)).update("\n");

    if (prefix && digest.copy().digest("hex") === prefix) from = index + 1;
  }

  const continued = from >= 0 && entries.slice(from).some((entry) => entry["workId"] === lastWork);

  return {
    cursor: input.turnId + "/" + digest.digest("hex"),
    continued,
    hasPriorEntries: entries.some((entry) => entry["id"] !== input.room?.discussionId),
    delta: continued ? JSON.stringify(entries.slice(from)) : "",
  };
}
