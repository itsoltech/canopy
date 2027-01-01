import { Provider, type CodexVoiceCommand, type ThreadSpec } from "@canopy/contracts";
import { codexVoice } from "@canopy/domain/codex-voices";
import { DiscordVoice } from "../bots/discord-voice.ts";
import type { GatewayLink } from "../gateway-link/index.ts";
import type { HostContext } from "./host-context.ts";
import { CommandError } from "./host-types.ts";
import { requireThreadPermission } from "./permission-commands.ts";
import { requireCurrentProvider } from "./provider-switch.ts";
import { threadSecretOutputGuard } from "./thread-secrets.ts";
import { VoiceCall } from "./voice-call.ts";
import { VoiceThreadInputs } from "./voice-thread-inputs.ts";

interface Session {
  call: VoiceCall;
  target: string;
  botId: string;
  claimed: boolean;
  lease: Timer;
  discord?: DiscordVoice;
  inputs?: VoiceThreadInputs;
}

export class HostVoice {
  readonly #sessions = new Map<string, Session>();
  readonly #pending = new Set<Promise<void>>();

  async drain() {
    await Promise.allSettled(this.#pending);
  }

  close() {
    for (const { call } of this.#sessions.values()) call.close();
  }

  thread(threadId: string) {
    for (const session of this.#sessions.values()) if (session.target === threadId) return session.inputs;

    return undefined;
  }

  bot(sessionId: string, botId: string) {
    const session = this.#sessions.get(sessionId);

    if (!session || session.discord || session.claimed || !botId || session.botId !== botId)
      throw new CommandError("VOICE_UNAVAILABLE", "The voice call has ended.", true);
    session.claimed = true;

    return session.call;
  }

  accept(ctx: HostContext, link: GatewayLink, command: CodexVoiceCommand) {
    if (ctx.state.link !== link) return;
    const { sessionId, action, thread, botId, sdp } = command;
    const existing = this.#sessions.get(sessionId);

    if (action === "stop") return existing?.call.close();

    if (action === "heartbeat") {
      existing?.lease.refresh();

      return;
    }

    if (action === "question") {
      if (existing && !existing.botId && !existing.discord)
        void existing.call.question(command.questionToken, command.questionContext);

      return;
    }

    if (action === "discord_context") {
      if (existing?.discord && (!botId || existing.botId === botId)) existing.discord.update(command.discordContext);

      return;
    }

    const discord = action === "discord_start";

    if ((!discord && action !== "start") || existing) return;

    const send = (state: string, answer = "", voice = "", detail = "") => {
      if (ctx.state.link !== link) return;

      try {
        link.send({ case: "codexVoice", value: { sessionId, state, sdp: answer, voice, detail } });
      } catch {
        this.#sessions.get(sessionId)?.call.close(true);
      }
    };

    const target = thread?.threadId || botId;

    if (
      (thread && botId) ||
      (discord && (thread || !sessionId)) ||
      !target ||
      !sdp ||
      ctx.state.closing ||
      ctx.state.shuttingDown ||
      ctx.state.memoryPressure ||
      ctx.state.updateDraining ||
      [...this.#sessions.values()].some((session) => session.target === target)
    )
      return send("error");

    const release = () => {
      clearTimeout(lease);
      this.#sessions.delete(sessionId);
    };

    const call = new VoiceCall(
      sessionId,
      sdp,
      send,
      release,
      codexVoice(command.voice),
      (questionToken, questionReply) => {
        if (!thread || ctx.state.link !== link || !this.#sessions.has(sessionId)) return;

        if (threadSecretOutputGuard(thread.threadId).redact(questionReply) !== questionReply) return;

        try {
          link.send({
            case: "codexVoice",
            value: { sessionId, state: "question_reply", questionToken, questionReply },
          });
        } catch {
          // The gateway drops pending voice answers with the link.
        }
      },
    );

    const lease = setTimeout(() => call.close(true), 15000);
    const channel = discord ? new DiscordVoice() : undefined;
    const inputs = thread && new VoiceThreadInputs(ctx, thread, call);
    this.#sessions.set(sessionId, {
      call,
      target,
      botId,
      claimed: false,
      lease,
      ...(inputs && { inputs }),
      ...(channel && { discord: channel }),
    });
    send("connecting");

    if (channel) {
      channel.update(command.discordContext);

      const pending = channel.run(ctx, command, call).then(
        () => call.close(),
        () => call.close(true),
      );

      this.#pending.add(pending);
      void pending.finally(() => this.#pending.delete(pending));
    } else if (thread)
      void this.#thread(ctx, thread, call).then(
        () => call.close(),
        () => call.close(true),
      );
  }

  async #thread(ctx: HostContext, spec: ThreadSpec, call: VoiceCall) {
    const { state, ops } = ctx;
    const id = spec.threadId;
    await ops.prepareThread(id);

    if (call.signal.aborted) return;
    await state.turnAdmissions.start(
      id,
      async (current) => {
        if (!current() || state.closedThreads.has(id) || state.rewindingThreads.has(id) || call.signal.aborted) return;

        if (spec.browserOnly) throw new Error("Browser-only sessions do not support voice.");
        requireCurrentProvider(ctx, spec);
        requireThreadPermission(ctx, spec);

        if (spec.provider !== Provider.CODEX || state.updateDraining || state.unloadingThreads.has(id)) return;
        ops.assignThreadWorkspace(spec);
        await ops.runCodex(
          spec.provider,
          (threads) => threads.voice(spec, call),
          ops.codexGroupOf(spec.providerProfileId),
        );
      },
      () => call.close(),
    );
  }
}
