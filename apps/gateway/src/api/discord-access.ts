import { create } from "@bufbuild/protobuf";
import { type bots, ui } from "@canopy/contracts";
import { Code, ConnectError, type HandlerContext } from "@connectrpc/connect";
import type { GatewayCore } from "../core/core.ts";
import { afterDatabaseCommit } from "../database-runner.ts";
import { coreState } from "../core/core-context.ts";
import { isDiscordInvitation } from "../messengers/index.ts";
import { ownerActor, requireActor } from "./actor.ts";

export async function manageDiscordAccess(
  core: GatewayCore,
  request: ui.ManageDiscordAccessRequest,
  context: HandlerContext,
) {
  const sent = Date.now();
  const { action, accountId, candidateId } = request;
  const actor = requireActor(context);
  const owner = actor.userId;
  const client = actor.authKind === "device" ? actor.deviceId : "local";
  const runtime = core.messengers;

  if (owner !== runtime.owner) throw new ConnectError("Discord account unavailable.", Code.PermissionDenied);
  const accounts = await runtime.run((s) => s.accounts(owner));
  const account = accounts.find((a) => a.id === accountId && a.provider === "discord");

  if (!account) throw new ConnectError("Discord account unavailable.", Code.NotFound);

  const session = runtime.discordPresence(accountId);
  const presence = session && account.externalId === "discord:" + session.botUserId ? session : undefined;
  const connected = !!(account.enabled && account.status === "connected" && presence?.online);
  let linked = await runtime.run((s) => s.discordOwner(owner, accountId));
  let linkCommand = "";

  switch (action) {
    case "status":
    case "directory":
      break;
    case "join":
      if (!connected || !presence || !linked || linked.id !== request.ownerId)
        throw new ConnectError("Check your linked Discord account.", Code.FailedPrecondition);
      void core.voice.discord.join(presence, request, sent);
      break;
    case "leave":
      if (!presence) throw new ConnectError("Discord disconnected.", Code.FailedPrecondition);
      core.voice.discord.leave(presence, request.botId, request.callId);
      break;
    case "unlink":
      await runtime.run((s) =>
        s.setDiscordOwner(owner, accountId, account.externalId.slice("discord:".length), undefined),
      );
      runtime.discordPresence(accountId)?.revoke();
      linked = undefined;
      break;
    case "begin":
    case "confirm": {
      if (!connected || !presence || presence !== runtime.discordPresence(accountId) || !presence.online)
        throw new ConnectError("Reconnect the Discord bot and try again.", Code.FailedPrecondition);

      if (linked) throw new ConnectError("Unlink the current Discord user first.", Code.AlreadyExists);

      if (action === "begin") linkCommand = presence.link.begin(client);
      else {
        const candidate = presence.link.consume(client, candidateId);

        if (!candidate) throw new ConnectError("Start a new Discord link and try again.", Code.FailedPrecondition);

        await runtime.run((s) => s.setDiscordOwner(owner, accountId, presence.botUserId, candidate));
        linked = candidate;
      }

      break;
    }

    default:
      throw new ConnectError("Unknown Discord account action.", Code.InvalidArgument);
  }

  const pending = presence?.link.pending(client);

  return create(ui.ManageDiscordAccessResponseSchema, {
    connected,
    voiceControlAvailable: true,
    ...(linked && presence && core.voice.discord.status(presence)),
    linkCommand,
    pending: !!pending,
    ...(pending?.candidate && { candidate: pending.candidate }),
    ...(linked && { owner: linked }),
    rooms: linked && connected ? (presence?.rooms(linked.id) ?? []) : [],
    ...(action === "directory" && presence?.directory(linked)),
  });
}

export async function sendBotInput(core: GatewayCore, request: bots.SendBotMessageRequest, context: HandlerContext) {
  const { botId, text, mentions, quotes, attachmentIds } = request;
  const actor = ownerActor(core, context);

  if (!actor || mentions.length || quotes.length || attachmentIds.length || !isDiscordInvitation(text))
    return core.bots.send(request, await core.attachmentLimits);

  const sent = Date.now();
  const input = await core.bots.run((s) => s.discordInvitation(actor.userId, request));

  if (input.created) {
    const { runtime, log } = core[coreState].options;
    afterDatabaseCommit(runtime, () => {
      void core.voice.discord
        .chat(botId, sent)
        .catch(() => "I couldn’t join. Check Discord voice in the bot’s messenger settings.")
        .then((reply) => core.bots.run((s) => s.discordReply(actor.userId, botId, input.id, reply)))
        .catch(() => log?.("discord-voice: could not save the invitation reply"));
    });
  }

  return input.id;
}
