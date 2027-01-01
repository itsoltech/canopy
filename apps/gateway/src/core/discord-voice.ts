import type { ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import type { DiscordTarget } from "../messengers/index.ts";
import type { GatewayCore } from "./core.ts";
import { AGENT_WORKER_ID } from "./agent-tools-validation.ts";

const snowflake = /^\d{17,20}$/;

export function discordRequestValid(request: ui.WatchCodexVoiceRequest) {
  return (
    !!request.botId &&
    !request.threadId &&
    !request.sdp &&
    !request.voice &&
    Boolean(request.discordAccountId) !== Boolean(request.discordRouteId) &&
    AGENT_WORKER_ID.test(request.discordAccountId || request.discordRouteId) &&
    snowflake.test(request.discordChannelId) &&
    snowflake.test(request.discordOwnerId)
  );
}

export const linkRequired = "Link your Discord user to this bot in Canopy and join your voice channel.";

/** Older clients identify an account through its saved route. Neither path grants voice access via text permissions. */
export async function discordDestination(
  core: GatewayCore,
  request: ui.WatchCodexVoiceRequest,
): Promise<{ workerId: string; discord: DiscordTarget }> {
  const { messengers, bots } = core;
  const { botId, discordRouteId, discordChannelId, discordOwnerId } = request;
  const owner = messengers.owner;
  const { workerId, config } = await bots.voice.destination(botId, true);
  let accountId = request.discordAccountId;

  if (discordRouteId) {
    const routes = await messengers.run((s) => s.routes(owner, botId));
    const route = routes.find((r) => r.id === discordRouteId && r.botId === botId);

    if (!route?.channelIds.includes(discordChannelId) || !route.userIds.includes(discordOwnerId))
      throw new ConnectError(linkRequired, Code.PermissionDenied);
    accountId = route.accountId;
  }

  const accounts = await messengers.run((s) => s.accounts(owner));

  const account = accounts.find(
    (a) => a.id === accountId && a.provider === "discord" && a.enabled && a.status === "connected",
  );

  const presence = account && messengers.discordPresence(account.id);

  if (!account || !presence?.online || account.externalId !== `discord:${presence.botUserId}`)
    throw new ConnectError("Connect the Discord account and try again.", Code.FailedPrecondition);

  const revision = presence.revision;
  const linked = await messengers.run((s) => s.discordOwner(owner, accountId));

  if (
    linked?.id !== discordOwnerId ||
    revision !== presence.revision ||
    messengers.discordPresence(accountId) !== presence
  )
    throw new ConnectError(linkRequired, Code.PermissionDenied);

  return {
    workerId,
    discord: {
      presence,
      revision,
      name: config.name,
      profile: config.providerInstance,
      model: config.model,
    },
  };
}
