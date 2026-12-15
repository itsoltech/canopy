import { Code, ConnectError } from "@connectrpc/connect";
import { expect } from "bun:test";
import { Provider } from "@canopy/contracts";
import { discordChannel, discordMessengerFixture, discordToken } from "./discord-messenger.ts";
import { eventually } from "./gateway.ts";
import { harnessBotsFor } from "./harness-bots.ts";

export const guildId = "405000000000000001";
export const ownerId = "405000000000000002";
export const otherId = "405000000000000003";
export const outsiderId = "405000000000000004";

export async function discordVoiceFixture() {
  const discord = discordMessengerFixture({ heartbeatIntervalMs: 100 });
  const f = await harnessBotsFor("sqlite", { messengerTransport: discord.transport });
  const api = f.gw.api;

  const close = async () => {
    await f.close();
    await discord.close();
  };

  try {
    const { id: botId } = await f.add(Provider.CODEX);

    const { account } = await api.saveMessengerAccount({
      name: "Discord calls",
      provider: "discord",
      botToken: discordToken,
    });

    const accountId = account!.id;
    const access = (action: string, candidateId = "") => api.manageDiscordAccess({ accountId, action, candidateId });
    discord.dispatch("GUILD_CREATE", {
      id: guildId,
      name: "Voice guild",
      channels: [
        { id: discordChannel, type: 2, name: "Team room" },
        { id: otherId, type: 0, name: "Chat" },
      ],
      voice_states: [
        { channel_id: discordChannel, user_id: ownerId, member: { nick: "Ada" } },
        { channel_id: discordChannel, user_id: otherId, member: { nick: "Leo" } },
      ],
    });
    f.gw.core.messengers.start();
    expect(
      await eventually(
        () => access("directory"),
        (result) => result.connected && result.channels.some((c) => c.id === discordChannel),
      ),
    ).toMatchObject({ connected: true });
    const request = { botId, discordAccountId: accountId, discordChannelId: discordChannel, discordOwnerId: ownerId };
    let sequence = 0;

    const message = (author: string, content: string) => ({
      id: String((BigInt(Date.now() - 1420070400000) << 22n) + BigInt(++sequence)),
      type: 0,
      channel_id: discordChannel,
      content,
      author: { id: author, username: author === ownerId ? "ada" : "another" },
    });

    async function link() {
      const { linkCommand } = await access("begin");
      expect(linkCommand.startsWith("canopy link ")).toBe(true);
      const invalid = message(outsiderId, linkCommand);
      discord.dispatch("MESSAGE_CREATE", { ...invalid, guild_id: guildId });
      discord.dispatch("MESSAGE_UPDATE", invalid);
      discord.dispatch("MESSAGE_CREATE", { ...invalid, author: { ...invalid.author, bot: true } });
      discord.dispatch("MESSAGE_CREATE", { ...invalid, webhook_id: otherId });
      discord.dispatch("MESSAGE_CREATE", message(ownerId, linkCommand));

      const proof = await eventually(
        () => access("status"),
        (s) => !!s.candidate,
      );

      expect(proof.candidate).toMatchObject({ id: ownerId, name: "@ada" });
      expect(proof.linkCommand).toBe("");
      expect(proof.owner).toBeUndefined();
      expect(await access("confirm", outsiderId).catch(ConnectError.from)).toMatchObject({
        code: Code.FailedPrecondition,
      });
      const verified = await access("confirm", ownerId);
      expect(verified.owner?.id).toBe(ownerId);
      expect(verified.rooms).toMatchObject([{ id: discordChannel, name: "Team room", server: "Voice guild" }]);
    }

    return { f, discord, api, botId, accountId, access, request, message, link, close };
  } catch (error) {
    await close();
    throw error;
  }
}
