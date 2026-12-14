import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { Code, ConnectError, type HandlerContext } from "@connectrpc/connect";
import type { GatewayCore } from "../core/core.ts";
import { requireActor } from "./actor.ts";

export async function manageDiscordAccess(
  core: GatewayCore,
  request: ui.ManageDiscordAccessRequest,
  context: HandlerContext,
) {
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
    linkCommand,
    pending: !!pending,
    ...(pending?.candidate && { candidate: pending.candidate }),
    ...(linked && { owner: linked }),
    rooms: linked && connected ? (presence?.rooms(linked.id) ?? []) : [],
    ...(action === "directory" && presence?.directory(linked)),
  });
}
