import { create, fromJsonString } from "@bufbuild/protobuf";
import { CodexVoiceEventSchema, ui } from "@canopy/contracts";
import type { CodexVoice } from "@canopy/domain/codex-voices";
import { selectRealtimeVoice } from "./realtime-voice.ts";
import { VoiceMeter } from "./voice-meter.ts";
import { encode } from "#lib/shared/wire.ts";
import { readServerEvents } from "#lib/shared/server-events.ts";

export type VoiceTarget = { threadId: string; botId?: never } | { botId: string; threadId?: never };

const interrupted = "Voice mode disconnected. Check your connection and try again.";
const connectionFailed = "Couldn’t start voice mode. Check your connection and try again.";

function microphoneError(cause: unknown): string {
  if (cause instanceof DOMException) {
    if (cause.name === "NotAllowedError" || cause.name === "SecurityError")
      return "Canopy can’t use your microphone. Allow microphone access and try again.";

    if (cause.name === "NotFoundError") return "Canopy can’t find a microphone. Connect one and try again.";
  }

  return "Canopy can’t open your microphone. Check your audio settings and try again.";
}

/** Each attempt owns its tracks, peer and signaling stream, including while the permission prompt is open. */
export class VoiceCall {
  readonly #controller = new AbortController();
  readonly #signal = this.#controller.signal;
  readonly meter = new VoiceMeter(this.#signal);
  #microphone?: MediaStreamTrack;
  #timeout?: ReturnType<typeof setTimeout>;
  #connected = false;
  #muted = false;

  constructor(
    private readonly onconnecting: () => void,
    private readonly onlive: () => void,
    private readonly onend: (error?: string) => void,
    private readonly voice?: CodexVoice,
  ) {}

  end(error?: string) {
    if (this.#signal.aborted) return;
    clearTimeout(this.#timeout);
    this.#controller.abort();
    this.onend(error);
  }

  mute(muted: boolean) {
    this.#muted = muted;

    if (this.#microphone) this.#microphone.enabled = !muted && (!this.voice || this.#connected);
  }

  #watchConnection() {
    // The gateway sends a heartbeat with each lease renewal. Stop audio if the signaling stream silently stalls.
    clearTimeout(this.#timeout);
    this.#timeout = setTimeout(() => this.end(this.#connected ? interrupted : connectionFailed), 45_000);
  }

  async start(target: VoiceTarget) {
    if (!window.isSecureContext)
      return this.end("Voice mode needs a secure connection. Open Canopy over HTTPS or use Canopy Desktop.");

    if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection)
      return this.end("This browser doesn’t support voice mode. Try another browser or use Canopy Desktop.");

    let stream: MediaStream;

    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (cause) {
      return this.end(microphoneError(cause));
    }

    // getUserMedia cannot be canceled. The user may have left or hung up while the prompt was open.
    const release = () => {
      for (const track of stream.getTracks()) track.stop();
    };

    const signal = this.#signal;

    if (signal.aborted) return release();
    signal.addEventListener("abort", release, { once: true });
    const [track] = stream.getAudioTracks();

    const disconnected = () => this.end("Your microphone disconnected. Connect it and try again.");

    if (!track || track.readyState === "ended") return disconnected();

    this.#microphone = track;
    // Realtime can start responding immediately. Send silence until the chosen voice is ready.
    this.mute(this.#muted);
    this.meter.watch("mic", track);
    track.addEventListener("ended", disconnected, { signal });

    this.onconnecting();
    this.#watchConnection();

    try {
      const { peer, answer } = this.#createPeer();
      peer.addTrack(track, stream);
      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);

      if (signal.aborted || !offer.sdp) return this.end(connectionFailed);
      await this.#signalOffer(target, offer.sdp, answer);
    } catch {
      return this.end(this.#connected ? interrupted : connectionFailed);
    }

    // A normal end has a closed event. EOF on its own is a dropped connection.
    this.end(interrupted);
  }

  #createPeer() {
    const signal = this.#signal;
    const peer = new RTCPeerConnection();
    signal.addEventListener("abort", () => peer.close(), { once: true });
    const channel = peer.createDataChannel("oai-events");
    channel.addEventListener("close", () => this.end(interrupted), { signal });
    channel.addEventListener("error", () => this.end(interrupted), { signal });

    const speaker = new Audio();
    let voiceReady = !this.voice;
    speaker.muted = !voiceReady;

    const connected = () => {
      if (this.#connected || !voiceReady || peer.connectionState !== "connected") return;
      this.#connected = true;
      this.mute(this.#muted);
      speaker.muted = false;
      this.#watchConnection();
      this.onlive();
    };

    signal.addEventListener(
      "abort",
      () => {
        speaker.pause();
        speaker.srcObject = null;
      },
      { once: true },
    );

    peer.addEventListener(
      "track",
      ({ track }) => {
        track.addEventListener("ended", () => this.end(interrupted), { signal });
        this.meter.watch("reply", track);
        speaker.srcObject = new MediaStream([track]);
        void speaker.play().catch(() => this.end("Canopy can’t play audio. Allow sound and try again."));
      },
      { signal },
    );

    peer.addEventListener(
      "connectionstatechange",
      () => {
        const state = peer.connectionState;

        if (state === "connected") connected();
        else if (state === "closed" || state === "failed" || state === "disconnected") this.end(interrupted);
      },
      { signal },
    );

    const answer = (sdp: string, voice: string) => {
      if (this.voice && this.voice !== voice) {
        selectRealtimeVoice(
          channel,
          this.voice,
          signal,
          () => {
            voiceReady = true;
            connected();
          },
          () => this.end("Codex couldn’t use this voice. Choose Default and start voice mode again."),
        );
      } else voiceReady = true;

      void peer.setRemoteDescription({ type: "answer", sdp }).catch(() => this.end(connectionFailed));
    };

    return { peer, answer };
  }

  async #signalOffer(target: VoiceTarget, sdp: string, answer: (sdp: string, voice: string) => void) {
    const signal = this.#signal;

    const request = create(ui.WatchCodexVoiceRequestSchema, { ...target, sdp, voice: this.voice ?? "" });

    const response = await fetch("/api/voice", {
      method: "POST",
      headers: { accept: "text/event-stream", "content-type": "application/json" },
      body: JSON.stringify(encode(ui.WatchCodexVoiceRequestSchema, request)),
      signal,
    });

    if (!response.ok || !response.body) return this.end(connectionFailed);

    await readServerEvents(response.body, signal, {
      maxEventBytes: 256 * 1024,
      interrupted,
      onmessage: (data) => {
        const event = fromJsonString(CodexVoiceEventSchema, data, { ignoreUnknownFields: true });

        if (event.state === "heartbeat" && this.#connected) this.#watchConnection();
        else if (event.state === "error") this.end(event.detail || connectionFailed);
        else if (event.state === "closed") this.end(event.detail || undefined);
        else if (event.state === "answer") answer(event.sdp, event.voice);
      },
    });
  }
}
