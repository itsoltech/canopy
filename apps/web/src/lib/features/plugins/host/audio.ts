export class LayerAudio {
  #context: AudioContext | undefined;
  #lastSound = -Infinity;

  prepare() {
    try {
      this.#context ??= new AudioContext();
      void this.#context.resume().catch(() => {});
    } catch {
      // The visual interaction continues even if the device has no audio output.
    }
  }

  async play(asset: Blob) {
    const context = this.#context;
    const now = performance.now();

    if (!context || context.state !== "running" || now - this.#lastSound < 150 || asset.type !== "audio/wav") return;
    this.#lastSound = now;

    const buffer = await context.decodeAudioData(await asset.arrayBuffer());

    if (context.state !== "running") return;
    const output = context.createBufferSource();
    const volume = context.createGain();
    output.buffer = buffer;
    volume.gain.value = 0.35;
    output.connect(volume).connect(context.destination);
    output.start();
  }

  close() {
    const context = this.#context;
    this.#context = undefined;

    if (context) void context.close().catch(() => {});
  }
}
