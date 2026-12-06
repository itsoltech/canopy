import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { requireOwnerBotTurn } from "../../messengers/owner-turn.ts";
import { Invalid } from "../../store/errors.ts";
import { isUuid } from "../../store/uuid.ts";
import { isSqlite, uuidSet } from "../storage.ts";
import { define, label, object, str, strings, type PlatformTool, type ToolContext } from "./shared.ts";

const maxRoomMembers = 32;

function groupInput(c: ToolContext) {
  const members = c.list("members")?.map((id) => id.toLowerCase());

  if (
    !members?.length ||
    members.length > maxRoomMembers ||
    members.some((id) => !isUuid(id)) ||
    new Set(members).size !== members.length
  )
    throw new Invalid(`Choose 1 to ${maxRoomMembers} distinct bot IDs from this computer using list_bots.`);

  return { name: c.string("name", 128), members, requestId: `${c.turn.id}:${c.call.id}` };
}

function requireGroupCreation(sql: SqlClient.SqlClient, c: ToolContext) {
  if (!isSqlite(sql)) return Effect.fail(new Invalid("Creating a bot group requires SQLite."));

  return requireOwnerBotTurn(sql, c.host.userId, c.turn, "Creating a bot group requires a private owner message.");
}

export const createBotGroup: PlatformTool = {
  ...define(
    "create_bot_group",
    "Create a group chat when the owner asks for one in this private conversation. Use list_bots to find the requested bots on this computer and pass their IDs. Include yourself only if requested. Return the group path to the owner.",
    object(
      {
        name: { ...str, maxLength: 128 },
        members: { ...strings, minItems: 1, maxItems: maxRoomMembers, uniqueItems: true },
      },
      ["name", "members"],
    ),
    (args) => `Creating group “${label(args["name"], "new group")}”`,
    (c) =>
      c.action(async () => {
        await c.host.actions.run(SqlClient.SqlClient.use((sql) => requireGroupCreation(sql, c)));
        const group = await c.host.createBotGroup(groupInput(c));

        return { ...group, path: `/bots/rooms/${encodeURIComponent(group.group_id)}` };
      }),
    "approval",
  ),
  async prepare(c) {
    if (c.call.has_approval) return undefined;
    const { name, members } = groupInput(c);

    const bots = await c.host.actions.run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* requireGroupCreation(sql, c);

        return yield* sql<{ id: string; name: string | null }>`SELECT id, configuration->>'name' AS name FROM bots
        WHERE owner_user_id=${c.host.userId} AND id IN (${uuidSet(sql, members)})
        AND archived_at IS NULL AND deleted_at IS NULL AND moved_to IS NULL ORDER BY name,id`;
      }),
    );

    if (bots.length !== members.length) throw new Invalid("A group member is unavailable.");

    const list = bots.map((bot) => {
      const member = label(bot.name, "Bot").replace(/[\\`*_<>[\]~]/g, "\\$&");

      return `- “${member}” (${bot.id})`;
    });

    return { prompt: [`Needs approval · Creating group “${label(name, "new group")}”`, ...list].join("\n") };
  },
};
