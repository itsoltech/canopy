import { Provider, type CodexVoiceCommand, type ThreadSpec } from "@canopy/contracts";
import { codexVoice } from "@canopy/domain/codex-voices";
import type { GatewayLink } from "../gateway-link/index.ts";
import type { HostContext } from "./host-context.ts";
import { CommandError } from "./host-types.ts";
import { requireThreadPermission } from "./permission-commands.ts";
import { requireCurrentProvider } from "./provider-switch.ts";
import { VoiceCall } from "./voice-call.ts";

interface Session {
  call: VoiceCall;
  target: string;
  botId: string;
  claimed: boolean;
  lease: Timer;
}

export class HostVoice {
  readonly #sessions = new Map<string, Session>();

  close() {
    for (const { call } of this.#sessions.values()) call.close();
  }

  bot(sessionId: string, botId: string) {
    const session = this.#sessions.get(sessionId);

    if (!session || session.claimed || !botId || session.botId !== botId)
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

    if (action !== "start" || existing) return;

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

    const call = new VoiceCall(sessionId, sdp, send, release, codexVoice(command.voice));
    const lease = setTimeout(() => call.close(true), 15000);
    this.#sessions.set(sessionId, { call, target, botId, claimed: false, lease });
    send("connecting");

    if (thread)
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
