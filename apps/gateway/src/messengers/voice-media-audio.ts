import {
  NetworkingStatusCode,
  VoiceConnectionStatus,
  type AudioReceiveStream,
  type VoiceConnection,
} from "@discordjs/voice";
import { createDecoder, createEncoder, type OpusDecoderHandle, type OpusEncoderHandle } from "libopus-wasm";

const frameMs = 20;
const samples = 960;
const silence = Buffer.from([0xf8, 0xff, 0xfe]);
const maxSpeakers = 8;

export interface AudioOptions {
  botUserId: string;
  allowed(userId: string): boolean;
  input(opus: Uint8Array, speakers: string[]): void;
}

interface Speaker {
  decoder: OpusDecoderHandle;
  stream: AudioReceiveStream;
  packets: Buffer[];
}

// Limit the jitter buffer to 200 ms, even if a stalled event loop delivers a burst.
function enqueue(queue: Buffer[], packet: Uint8Array) {
  if (!packet.length || packet.length > 1275) return;

  if (queue.length >= 10) queue.shift();
  queue.push(Buffer.from(packet));
}

function encrypted(connection: VoiceConnection) {
  if (connection.state.status !== VoiceConnectionStatus.Ready) return false;
  const { state } = connection.state.networking;

  // DAVE key negotiation can outlast the transport handshake. The library passes
  // Opus through unencrypted before the group keys arrive.
  return state.code === NetworkingStatusCode.Ready && state.dave?.protocolVersion && state.dave.session?.ready;
}

function decode(decoder: OpusDecoderHandle, packet: Buffer) {
  try {
    const pcm = decoder.decode(packet);

    if (pcm.length === samples) return pcm;
  } catch {
    // Drop a malformed packet without tearing down other speakers.
    decoder.reset();
  }

  return undefined;
}

export async function createDiscordAudio(options: AudioOptions) {
  const encoder = await createEncoder({ sampleRate: 48_000, channels: 1, frameSize: samples });
  const decoders: OpusDecoderHandle[] = [];

  try {
    for (let i = 0; i < maxSpeakers; i++)
      decoders.push(await createDecoder({ sampleRate: 48_000, channels: 1, maxFrameSize: samples }));

    return new DiscordAudio(options, encoder, decoders);
  } catch (error) {
    encoder.free();

    for (const decoder of decoders) decoder.free();
    throw error;
  }
}

export class DiscordAudio {
  readonly #speakers = new Map<string, Speaker>();
  readonly #outgoing: Buffer[] = [];
  #padding = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #connection: VoiceConnection | undefined;

  constructor(
    private readonly options: AudioOptions,
    private readonly encoder: OpusEncoderHandle,
    private readonly decoders: OpusDecoderHandle[],
  ) {}

  start(connection: VoiceConnection, ready: () => void, fail: () => void) {
    this.#connection = connection;
    connection.receiver.speaking.on("start", this.#subscribe);
    let active = false;
    let lastEncrypted = performance.now();
    let next = performance.now() + frameMs;

    const tick = () => {
      if (!this.#connection) return;
      next = Math.max(next + frameMs, performance.now() + 1);
      this.#timer = setTimeout(tick, next - performance.now());

      try {
        if (!encrypted(connection)) {
          if (!active) return;

          if (performance.now() - lastEncrypted >= 20_000) return fail();
          this.#outgoing.length = 0;

          for (const speaker of this.#speakers.values()) speaker.packets.length = 0;
          this.options.input(silence, []);

          return;
        }

        lastEncrypted = performance.now();

        if (!active) {
          active = true;
          ready();

          if (!this.#connection) return;
        }

        this.#send(connection);

        if (this.#connection) this.#receive(connection);
      } catch {
        fail();
      }
    };

    this.#timer = setTimeout(tick, frameMs);
  }

  play(opus: Uint8Array) {
    if (this.#connection && encrypted(this.#connection)) enqueue(this.#outgoing, opus);
  }

  close() {
    clearTimeout(this.#timer);
    this.#connection?.receiver.speaking.off("start", this.#subscribe);
    this.#connection = undefined;
    this.#outgoing.length = 0;

    for (const speaker of this.#speakers.values()) {
      speaker.stream.destroy();
      speaker.decoder.free();
    }

    this.#speakers.clear();

    for (const decoder of this.decoders) decoder.free();
    this.encoder.free();
  }

  #send(connection: VoiceConnection) {
    const packet = this.#outgoing.shift();

    if (packet && !packet.equals(silence)) {
      connection.playOpusPacket(packet);
      this.#padding = 5;
    } else if (this.#padding > 0) {
      // Discord requires five silence packets before clearing the speaking flag.
      connection.playOpusPacket(silence);

      if (--this.#padding === 0) connection.setSpeaking(false);
    }
  }

  readonly #subscribe = (id: string) => {
    const connection = this.#connection;

    if (!connection || this.#speakers.has(id) || id === this.options.botUserId || !this.options.allowed(id)) return;
    const decoder = this.decoders.pop();

    if (!decoder) return;
    const stream = connection.receiver.subscribe(id);
    const packets: Buffer[] = [];

    this.#speakers.set(id, { stream, packets, decoder });
    stream.on("data", (packet: Buffer) => {
      if (encrypted(connection) && this.options.allowed(id)) enqueue(packets, packet);
    });
    stream.on("error", () => stream.destroy());
  };

  #receive(connection: VoiceConnection) {
    if (!this.#speakers.size) return this.options.input(silence, []);
    const speakers: string[] = [];
    const sum = new Int32Array(samples);

    for (const [id, speaker] of this.#speakers) {
      const { stream, packets, decoder } = speaker;

      // Permissions can change while a packet is queued. Discard decoder history too.
      if (
        stream.destroyed ||
        !this.options.allowed(id) ||
        (!packets.length && !connection.receiver.speaking.users.has(id))
      ) {
        this.#speakers.delete(id);
        stream.destroy();
        decoder.reset();
        this.decoders.push(decoder);
        this.encoder.reset();
        continue;
      }

      const packet = packets.shift();

      if (!packet || packet.equals(silence)) continue;
      const pcm = decode(decoder, packet);

      if (!pcm) continue;
      speakers.push(id);

      for (let i = 0; i < samples; i++) sum[i] = (sum[i] ?? 0) + (pcm[i] ?? 0);
    }

    if (!speakers.length) return this.options.input(silence, []);
    // Keep a single encoder history across speaker changes and overlaps.
    const mixed = Int16Array.from(sum, (sample) => sample / speakers.length);

    this.options.input(this.encoder.encode(mixed), speakers);
  }
}
