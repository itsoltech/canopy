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
    AGENT_WORKER_ID.test(request.discordRouteId) &&
    snowflake.test(request.discordChannelId) &&
    snowflake.test(request.discordOwnerId)
  );
}

/** Resolve from the installation owner's saved route, never from client-supplied membership or credentials. */
export async function discordDestination(
  core: GatewayCore,
  request: ui.WatchCodexVoiceRequest,
): Promise<{ workerId: string; discord: DiscordTarget }> {
  const { messengers, bots } = core;
  const { botId, discordRouteId, discordChannelId, discordOwnerId } = request;
  const owner = messengers.owner;
  const { workerId, config } = await bots.voice.destination(botId, true);
  const routes = await messengers.run((s) => s.routes(owner, botId));
  const route = routes.find((r) => r.id === discordRouteId && r.botId === botId);

  if (!route?.channelIds.includes(discordChannelId) || !route.userIds.includes(discordOwnerId))
    throw new ConnectError("Choose a saved Discord channel and an allowed author.", Code.PermissionDenied);

  const accounts = await messengers.run((s) => s.accounts(owner));

  const account = accounts.find(
    (a) => a.id === route.accountId && a.provider === "discord" && a.enabled && a.status === "connected",
  );

  const presence = account && messengers.discordPresence(account.id);

  if (!presence || account.externalId !== `discord:${presence.botUserId}`)
    throw new ConnectError("Connect the Discord account and try again.", Code.FailedPrecondition);

  return {
    workerId,
    discord: {
      presence,
      allowed: route.userIds,
      name: config.name,
      profile: config.providerInstance,
      model: config.model,
    },
  };
}
