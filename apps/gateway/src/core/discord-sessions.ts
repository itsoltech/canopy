import { create } from "@bufbuild/protobuf";
import { Provider, ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { detachDatabaseScope } from "../database-runner.ts";
import type { DiscordInvitation, DiscordPresence } from "../messengers/index.ts";
import { AGENT_WORKER_ID } from "./agent-tools-validation.ts";
import { discordRequestValid, linkRequired } from "./discord-voice.ts";
import type { GatewayCore } from "./core.ts";

const chooseChannel = "Choose your voice channel in Canopy under Messengers → Discord voice.";
const joinFirst = "Join a regular voice channel in Discord, then ask me to join again.";
const failed = "I couldn’t join. Check Discord voice in the bot’s messenger settings.";
const ended = "The call ended.";
const busy = "End the other voice call on this Discord account first.";

interface Session extends Join {
  id: string;
  revision: number;
  controller: AbortController;
  result: ReturnType<typeof Promise.withResolvers<string>>;
  state: "connecting" | "ready" | "error";
  detail: string;
}

interface Join {
  accountId: string;
  botId: string;
  ownerId: string;
  channelId: string;
}

/** One call per live Discord connection. UI clients only observe and control it. */
export class DiscordSessions {
  readonly #sessions = new WeakMap<DiscordPresence, Session>();

  constructor(private readonly core: GatewayCore) {}

  #current(presence: DiscordPresence) {
    const call = this.#sessions.get(presence);

    return call?.revision === presence.revision ? call : undefined;
  }

  status(presence: DiscordPresence) {
    const call = this.#current(presence);

    if (!call) return {};

    return {
      callId: call.state === "error" ? "" : call.id,
      callBotId: call.botId,
      callChannelId: call.channelId,
      callState: call.state,
      callDetail: call.detail,
    };
  }

  leave(presence: DiscordPresence, botId: string, callId: string) {
    const call = this.#current(presence);

    if (!call || call.id !== callId || call.botId !== botId)
      throw new ConnectError("The call changed. Refresh Discord voice.", Code.FailedPrecondition);
    presence.withdraw(call.ownerId, call.channelId);
    this.#sessions.delete(presence);
    call.controller.abort();
    call.result.resolve(ended);
  }

  join(presence: DiscordPresence, input: Join, sent: number) {
    const { accountId, botId, channelId, ownerId } = input;

    const request = create(ui.WatchCodexVoiceRequestSchema, {
      botId,
      discordAccountId: accountId,
      discordChannelId: channelId,
      discordOwnerId: ownerId,
    });

    if (!discordRequestValid(request) || !AGENT_WORKER_ID.test(botId))
      throw new ConnectError("Invalid Discord voice request.", Code.InvalidArgument);

    const revision = presence.revision;

    const current = () =>
      this.core.messengers.discordPresence(accountId) === presence &&
      presence.revision === revision &&
      presence.rooms(ownerId, undefined, sent).some((room) => room.id === channelId);

    if (!current()) throw new ConnectError(joinFirst, Code.FailedPrecondition);
    const previous = this.#current(presence);

    if (previous && previous.state !== "error") {
      if (previous.channelId !== channelId || previous.botId !== botId)
        throw new ConnectError(busy, Code.AlreadyExists);

      return previous.result.promise;
    }

    const call: Session = {
      id: crypto.randomUUID(),
      accountId,
      channelId,
      ownerId,
      botId,
      revision,
      controller: new AbortController(),
      result: Promise.withResolvers<string>(),
      state: "connecting",
      detail: "",
    };

    this.#sessions.set(presence, call);
    // The request may finish or its tab may disappear before the worker answers.
    void detachDatabaseScope(() => this.#run(presence, request, call, current));

    return call.result.promise;
  }

  async #run(presence: DiscordPresence, request: ui.WatchCodexVoiceRequest, call: Session, current: () => boolean) {
    try {
      for await (const event of this.core.voice.watch(request, call.controller.signal, current)) {
        if (event.state === "ready") {
          call.state = "ready";
          call.result.resolve("I’m in your voice channel. Send `canopy voice off` to end the call.");
        } else if (event.state === "error") call.detail = event.detail || failed;
      }
    } catch {
      call.detail = failed;
    } finally {
      if (this.#sessions.get(presence) === call) {
        if (call.detail && current()) call.state = "error";
        else this.#sessions.delete(presence);
      }

      call.result.resolve(call.detail || ended);
    }
  }

  async invite(accountId: string, presence: DiscordPresence, input: DiscordInvitation) {
    const { messengers, bots } = this.core;
    const { userId, guildId, botName, sent } = input;
    const revision = presence.revision;
    const linked = await messengers.run((s) => s.discordOwner(messengers.owner, accountId));

    if (linked?.id !== userId || !presence.online || messengers.discordPresence(accountId) !== presence) return "";
    const rooms = presence.rooms(userId, guildId, sent);

    if (!rooms.length) return joinFirst;

    if (rooms.length !== 1) return chooseChannel;

    const name = botName?.trim().toLowerCase();

    let candidates = (await bots.list()).filter(
      ({ configuration: config }) =>
        config?.provider === Provider.CODEX && (!name || config.name.toLowerCase() === name),
    );

    if (!name && candidates.length > 1) {
      const routes = await messengers.run((s) => s.routes(messengers.owner));
      candidates = candidates.filter((bot) => routes.some((r) => r.accountId === accountId && r.botId === bot.id));
    }

    if (candidates.length !== 1)
      return "I couldn’t identify the bot. Use `/join-channel` and enter the Canopy bot’s name in `bot`.";

    return this.#summon(
      presence,
      revision,
      { accountId, botId: candidates[0]!.id, ownerId: userId, channelId: rooms[0]!.id },
      sent,
    );
  }

  async chat(botId: string, sent: number) {
    const runtime = this.core.messengers;
    const accounts = await runtime.run((s) => s.accounts(runtime.owner));
    const choices: { presence: DiscordPresence; revision: number; input: Join }[] = [];

    for (const account of accounts) {
      if (account.provider !== "discord" || !account.enabled) continue;
      const presence = runtime.discordPresence(account.id);

      if (!presence?.online) continue;
      const revision = presence.revision;
      const linked = await runtime.run((s) => s.discordOwner(runtime.owner, account.id));

      if (!linked) continue;

      for (const room of presence.rooms(linked.id, undefined, sent))
        choices.push({
          presence,
          revision,
          input: { botId, accountId: account.id, ownerId: linked.id, channelId: room.id },
        });
    }

    if (!choices.length) return linkRequired;

    if (choices.length !== 1) return chooseChannel;
    const choice = choices[0]!;

    return this.#summon(choice.presence, choice.revision, choice.input, sent);
  }

  #summon(presence: DiscordPresence, revision: number, input: Join, sent: number) {
    if (presence.revision !== revision || Date.now() - sent > 30_000) return joinFirst;

    try {
      return this.join(presence, input, sent);
    } catch (error) {
      return error instanceof ConnectError && error.code === Code.AlreadyExists ? busy : failed;
    }
  }
}
