import { EventEmitter } from "node:events";
import { Option, Schema } from "effect";

export { startDiscordMedia } from "../../src/messengers/voice-media.ts";

const protocol = Schema.decodeUnknownOption(
  Schema.Struct({ op: Schema.Literal(1), d: Schema.Struct({ data: Schema.Struct({ mode: Schema.String }) }) }),
);

export const sockets: Socket[] = [];
export const datagrams: Datagram[] = [];

export default class Socket {
  readonly selected = Promise.withResolvers<string>();
  readonly keyPackage = Promise.withResolvers<Buffer>();
  closed = false;
  onmessage?: (event: { data: Buffer | string }) => void;
  onerror?: (error: Error) => void;
  onopen?: () => void;

  constructor(readonly url: string) {
    sockets.push(this);
  }

  send(data: string | Buffer) {
    if (Buffer.isBuffer(data)) {
      if (data[0] === 26) this.keyPackage.resolve(data.subarray(1));

      return;
    }

    const request = Option.getOrUndefined(protocol(JSON.parse(data)));

    if (request) this.selected.resolve(request.d.data.mode);
  }

  packet(op: number, d: Schema.Json) {
    this.onmessage?.({ data: JSON.stringify({ op, d }) });
  }

  binary(op: number, data: Buffer) {
    this.onmessage?.({ data: Buffer.concat([Buffer.of(0, 1, op), data]) });
  }

  close() {
    this.closed = true;
  }
}

class Datagram extends EventEmitter {
  readonly audio = Promise.withResolvers<Buffer>();
  closed = false;

  send(data: Buffer) {
    if (this.closed) throw new Error("Sent a datagram after transfer");

    if (data[0] === 0x80) this.audio.resolve(data);
  }

  discover() {
    const reply = Buffer.alloc(74);
    reply.writeUInt16BE(2);
    reply.write("192.0.2.1", 8);
    reply.writeUInt16BE(40000, 72);
    this.emit("message", reply);
  }

  close() {
    this.closed = true;
    this.emit("close");
  }
}

export function createSocket() {
  const socket = new Datagram();
  datagrams.push(socket);

  return socket;
}
