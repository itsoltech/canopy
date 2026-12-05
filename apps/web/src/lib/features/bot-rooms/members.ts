import type { bots, ui } from "@canopy/contracts";

export type RoomBot = { botId: string; name: string };

export function eligibleBots(bots: readonly bots.Bot[], projectId: string): RoomBot[] {
  return bots.flatMap((bot) => {
    const scope = bot.configuration?.projectScope;
    const allowed = !scope || scope.allProjects || scope.projectIds.includes(projectId);

    return allowed && !bot.archived && !bot.nodeId ? [{ botId: bot.id, name: bot.configuration?.name || bot.id }] : [];
  });
}

export function memberLabel(member: RoomBot, members: readonly RoomBot[]) {
  return members.some((other) => other.botId !== member.botId && other.name === member.name)
    ? `${member.name} · ${member.botId}`
    : member.name;
}

export function roomAuthor(botId: string, room: ui.BotRoom, bots: readonly bots.Bot[]) {
  if (!botId) return "You";
  const member = room.members.find((item) => item.botId === botId);

  return member
    ? memberLabel(member, room.members)
    : bots.find((item) => item.id === botId)?.configuration?.name || botId;
}
