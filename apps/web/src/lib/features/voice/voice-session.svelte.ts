import { beforeNavigate } from "$app/navigation";
import type { CodexVoice } from "@canopy/domain/codex-voices";
import { tick } from "svelte";
import { VoiceCall, type VoiceTarget } from "./voice-client.ts";

let current: VoiceCall | undefined;

export class VoiceSession {
  #call?: VoiceCall;
  #trigger?: HTMLButtonElement;
  state = $state<"idle" | "permission" | "connecting" | "live" | "ending">("idle");
  muted = $state(false);
  connectedAt = $state(0);
  error = $state<string>();
  checkTranscript = $state(false);

  constructor(private readonly target: VoiceTarget) {}

  get bot() {
    return !!this.target.botId;
  }

  get showBar() {
    return this.state !== "idle" || !!this.error || this.checkTranscript;
  }

  get meter() {
    return this.#call?.meter;
  }

  start(trigger: HTMLButtonElement, voice?: CodexVoice) {
    if (this.#call) return;
    this.checkTranscript = false;

    if (current) {
      this.error = "Voice mode is already on. End the other call first.";

      return;
    }

    this.error = undefined;
    this.#trigger = trigger;
    this.state = "permission";

    const call = new VoiceCall(
      () => (this.state = "connecting"),
      () => {
        if (this.state !== "live") this.connectedAt = performance.now();
        this.state = "live";
      },
      (error) => {
        this.#call = undefined;
        current = undefined;
        this.checkTranscript = this.bot && (this.state === "live" || this.state === "ending");
        this.state = "idle";
        this.muted = false;
        this.error = error;
      },
      voice,
    );

    this.#call = call;
    current = call;
    void call.start(this.target);
  }

  toggleMute() {
    if (this.state === "ending") return;
    this.muted = !this.muted;
    this.#call?.mute(this.muted);
  }

  hangUp() {
    if (this.state !== "live" || !this.#call) return;

    if (!this.bot) return this.close(true);
    this.state = "ending";
    this.muted = true;
    this.#call.finishSpeaking();
  }

  close(restoreFocus = false) {
    this.#call?.end();
    this.error = undefined;
    this.checkTranscript = false;
    const trigger = this.#trigger;
    this.#trigger = undefined;

    if (restoreFocus) void tick().then(() => trigger?.focus({ preventScroll: true }));
  }
}

/** Keep the call alive across feed updates and incoming questions, independent of the text editor. */
export function useVoiceSession(kind: "thread" | "bot", getId: () => string | undefined) {
  const id = $derived(window.canopyConversation ? undefined : getId());
  const session = $derived(id ? new VoiceSession(kind === "thread" ? { threadId: id } : { botId: id }) : undefined);

  beforeNavigate(({ from, to }) => {
    if (from?.url.pathname !== to?.url.pathname) session?.close();
  });

  $effect(() => {
    const active = session;

    if (!active) return;
    const close = () => active.close();
    window.addEventListener("pagehide", close);

    return () => {
      window.removeEventListener("pagehide", close);
      close();
    };
  });

  return {
    get session() {
      return session;
    },
  };
}
