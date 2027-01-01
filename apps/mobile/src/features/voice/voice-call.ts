import { AppState, PermissionsAndroid, Platform } from "react-native";
import { requireOptionalNativeModule, type EventSubscription } from "expo";
import type { Client } from "@connectrpc/connect";
import type { ui } from "@canopy/contracts";
import type { CodexVoice } from "@canopy/domain/codex-voices";
import type { MediaStream, MediaStreamTrack, RTCPeerConnection } from "react-native-webrtc";

export type VoiceTarget = { threadId: string; botId?: never } | { botId: string; threadId?: never };

interface SpeakerState {
  enabled: boolean;
  busy?: boolean;
  failed?: boolean;
}

const speakerphone = requireOptionalNativeModule<{
  setEnabled(enabled: boolean): Promise<void>;
  addListener(event: "onSpeakerLost", listener: () => void): EventSubscription;
}>("CanopySpeakerphone");

export type VoiceState =
  | { phase: "idle"; error?: string; microphone?: boolean; retry?: { muted: boolean } }
  | { phase: "permission" }
  | { phase: "connecting"; muted: boolean }
  | { phase: "live"; connectedAt: number; muted: boolean; peer: RTCPeerConnection; speaker?: SpeakerState };

const interrupted = "Voice mode disconnected. Check your connection and try again.";
const denied = "Canopy can’t use your microphone. Allow microphone access in Settings and try again.";
const failed = "Couldn’t start voice mode. Check your connection and try again.";
let current: AbortSignal | undefined;

/** One foreground call owns both the native tracks and the gateway lease, including during setup. */
export class VoiceCall {
  readonly #controller = new AbortController();
  #peer?: RTCPeerConnection;
  #stream?: MediaStream;
  #androidPrompt = false;
  #mic?: MediaStreamTrack;
  #timeout?: ReturnType<typeof setTimeout>;
  #subscription?: ReturnType<typeof AppState.addEventListener>;
  #speakerLoss?: EventSubscription;
  #call?: Extract<VoiceState, { phase: "connecting" | "live" }>;
  #answered = false;

  constructor(private readonly update: (state: VoiceState) => void) {}

  end(error?: string, microphone = false) {
    if (this.#controller.signal.aborted) return;
    clearTimeout(this.#timeout);
    this.#subscription?.remove();
    this.#speakerLoss?.remove();

    // Both native modules serialize route changes, including a hangup during a switch.
    if (this.#call?.phase === "live") void speakerphone?.setEnabled(false).catch(() => {});
    this.#controller.abort();
    this.#mic?.stop();
    this.#peer?.close();
    this.#stream?.release();

    if (current === this.#controller.signal) current = undefined;
    const retry = error && this.#answered && this.#call ? { muted: this.#call.muted } : undefined;
    this.update({ phase: "idle", error, microphone, retry });
  }

  toggleMute() {
    if (!this.#call || !this.#mic || this.#controller.signal.aborted) return;
    this.#call = { ...this.#call, muted: !this.#call.muted };
    this.#mic.enabled = this.#call.phase === "live" && !this.#call.muted;
    this.update(this.#call);
  }

  async setSpeaker(enabled: boolean) {
    if (!speakerphone || this.#controller.signal.aborted || this.#call?.phase !== "live") return;
    const speaker = this.#call.speaker;

    if (!speaker || speaker.busy || speaker.enabled === enabled) return;
    const pending = { enabled: speaker.enabled, busy: true };
    this.#showSpeaker(pending);

    try {
      await speakerphone.setEnabled(enabled);

      if (this.#call.speaker === pending) this.#showSpeaker({ enabled });
    } catch {
      if (this.#call.speaker === pending) this.#showSpeaker({ enabled: speaker.enabled, failed: true });
    }
  }

  #showSpeaker(speaker: SpeakerState) {
    if (this.#controller.signal.aborted || this.#call?.phase !== "live") return;
    this.#call = { ...this.#call, speaker };
    this.update(this.#call);
  }

  get #live() {
    return this.#call?.phase === "live";
  }

  #watchConnection() {
    clearTimeout(this.#timeout);
    this.#timeout = setTimeout(() => this.end(this.#live ? interrupted : failed), 45_000);
  }

  // Android pauses the Activity for its permission dialog. Ask before opening any media
  // and tolerate that pause only while the system owns this particular request.
  async #requestAndroidPermission() {
    const permission = PermissionsAndroid.PERMISSIONS.RECORD_AUDIO;

    if (await PermissionsAndroid.check(permission)) return true;

    if (this.#controller.signal.aborted || AppState.currentState !== "active") return false;

    this.#androidPrompt = true;

    try {
      return (await PermissionsAndroid.request(permission)) === PermissionsAndroid.RESULTS.GRANTED;
    } finally {
      this.#androidPrompt = false;
    }
  }

  async start(api: Client<typeof ui.GatewayService>, target: VoiceTarget, voice?: CodexVoice, muted = false) {
    if (current) return this.end("Voice mode is already on. End the other call first.");

    if (AppState.currentState !== "active") return this.end();
    current = this.#controller.signal;
    this.#subscription = AppState.addEventListener("change", (state) => {
      if (state === "background" && !this.#androidPrompt) this.end();
    });
    this.update({ phase: "permission" });
    const signal = this.#controller.signal;

    try {
      const rtc = await import("react-native-webrtc");

      if (signal.aborted) return;

      if (Platform.OS === "android") {
        const granted = await this.#requestAndroidPermission();

        if (signal.aborted) return;

        if (!granted) return this.end(denied, true);

        if (AppState.currentState !== "active") return this.end();
      }

      // On iOS getUserMedia requests microphone permission. A prompt may outlive this screen.
      const stream = await rtc.mediaDevices.getUserMedia({ audio: true }).catch(() => undefined);

      if (signal.aborted) return stream?.release();
      this.#stream = stream;
      const mic = stream?.getAudioTracks()[0];

      if (!stream || !mic || mic.readyState === "ended") return this.end(denied, true);

      this.#mic = mic;
      mic.enabled = false;
      mic.onended = () => this.end("Your microphone disconnected. Connect it and try again.");
      this.#call = { phase: "connecting", muted };
      this.update(this.#call);
      this.#watchConnection();
      const peer = new rtc.RTCPeerConnection({ iceServers: [] });
      this.#peer = peer;
      this.#listen(peer, mic);
      peer.addTrack(mic, stream);
      // Both native WebRTC stacks create an offer when no description is supplied in the stable state.
      await peer.setLocalDescription();
      const sdp = peer.localDescription?.sdp;

      if (signal.aborted || !sdp) return this.end(failed);

      // A retry would start another call. Keep this one Connect stream open until teardown.
      for await (const event of api.watchCodexVoice({ ...target, sdp, voice: voice ?? "" }, { signal })) {
        if (signal.aborted) return;

        if (event.state === "error") return this.end(event.detail || failed);

        if (event.state === "closed") return this.end(event.detail || undefined);

        if (event.state === "answer") {
          this.#answered = true;
          await peer.setRemoteDescription({ type: "answer", sdp: event.sdp });
        }

        if (event.state === "heartbeat" && this.#live) this.#watchConnection();
      }
    } catch {
      return this.end(this.#live ? interrupted : failed);
    }

    this.end(interrupted);
  }

  #listen(peer: RTCPeerConnection, mic: MediaStreamTrack) {
    const channel = peer.createDataChannel("oai-events");
    const disconnect = () => this.end(interrupted);
    channel.onclose = disconnect;
    channel.onerror = disconnect;
    // Remote audio plays through the native WebRTC audio device, without a video view.
    peer.addEventListener("track", ({ track }) => {
      if (track) track.onended = disconnect;
    });
    peer.onconnectionstatechange = () => {
      if (this.#controller.signal.aborted) return;
      const state = peer.connectionState;

      if (state === "closed" || state === "failed" || state === "disconnected") return disconnect();

      if (state !== "connected" || this.#call?.phase !== "connecting") return;
      const { muted } = this.#call;
      mic.enabled = !muted;
      const speaker = speakerphone ? { enabled: false } : undefined;
      this.#call = { phase: "live", connectedAt: Date.now(), muted, peer, speaker };
      this.#speakerLoss = speakerphone?.addListener("onSpeakerLost", () => this.#showSpeaker({ enabled: false }));
      this.#watchConnection();
      this.update(this.#call);
    };
  }
}
