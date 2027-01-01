/** A local tap on one WebRTC track. Nothing connects to the audio output. */
class Channel {
  readonly #source: MediaStreamAudioSourceNode;
  readonly #analyser: AnalyserNode;
  readonly #samples = new Float32Array(1024);
  readonly envelope = new Float32Array(32);
  level = 0;

  constructor(
    context: AudioContext,
    private readonly track: MediaStreamTrack,
  ) {
    this.#source = context.createMediaStreamSource(new MediaStream([track]));
    this.#analyser = context.createAnalyser();
    this.#analyser.fftSize = this.#samples.length;
    this.#source.connect(this.#analyser);
  }

  sample(elapsedMs: number) {
    if (!this.track.enabled || this.track.muted || this.track.readyState === "ended") {
      this.level = 0;
      this.envelope.fill(0);

      return;
    }

    this.#analyser.getFloatTimeDomainData(this.#samples);
    let sum = 0;

    for (const amplitude of this.#samples) sum += amplitude * amplitude;
    // Compress the speech range and let peaks decay more slowly than they rise.
    const rms = Math.sqrt(sum / this.#samples.length);
    const strength = 1 - Math.exp(-14 * Math.max(0, rms - 0.006));
    this.level = Math.max(strength, this.level * Math.exp(-elapsedMs / 180));
    this.envelope.copyWithin(1, 0);
    this.envelope[0] = strength;
  }

  disconnect() {
    this.#source.disconnect();
    this.#analyser.disconnect();
  }
}

export class VoiceMeter {
  #context?: AudioContext;
  mic: Channel | undefined;
  reply: Channel | undefined;

  constructor(signal: AbortSignal) {
    signal.addEventListener(
      "abort",
      () => {
        this.mic?.disconnect();
        this.reply?.disconnect();
        void this.#context?.close().catch(() => {});
      },
      { once: true },
    );
  }

  watch(side: "mic" | "reply", track: MediaStreamTrack) {
    // Metering is optional. A blocked Web Audio context must not interrupt playback.
    try {
      this.#context ??= new AudioContext();

      if (this.#context.state === "suspended") void this.#context.resume().catch(() => {});
      this[side]?.disconnect();
      this[side] = new Channel(this.#context, track);
    } catch {
      this[side] = undefined;
    }
  }
}
