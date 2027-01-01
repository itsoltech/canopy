import { createCipheriv, createDecipheriv, generateKeyPairSync, sign } from "node:crypto";
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { DAVESession } from "@snazzah/davey";
import { createEncoder } from "libopus-wasm";

// RFC 9420 variable-length vectors for a small MLS proposal.
function vector(value: Buffer) {
  const size = value.length;

  return Buffer.concat([size < 64 ? Buffer.of(size) : Buffer.of(64 + (size >> 8), size & 255), value]);
}

/** A second DAVE endpoint adds the bot to its group with an external MLS proposal. */
export function welcomeBot(channel: string, bot: string, keyPackage: Buffer) {
  const user = "3456789012345678";
  const peer = new DAVESession(1, user, channel);
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const point = publicKey.export({ format: "der", type: "spki" }).subarray(-65);
  const sender = Buffer.concat([vector(point), Buffer.of(0, 1, 1, 0)]);
  peer.setExternalSender(sender);
  const group = Buffer.alloc(8);
  group.writeBigUInt64BE(BigInt(channel));

  // MLS 1.0 PublicMessage, epoch 0, external sender 0, empty authenticated data, Proposal(Add).
  const content = Buffer.concat([
    Buffer.of(0, 1, 0, 1),
    vector(group),
    Buffer.alloc(8),
    Buffer.of(2, 0, 0, 0, 0, 0, 2, 0, 1),
    keyPackage,
  ]);

  const signed = Buffer.concat([vector(Buffer.from("MLS 1.0 FramedContentTBS")), vector(content)]);
  const signature = sign("sha256", signed, privateKey);

  const { commit, welcome } = peer.processProposals(0, vector(Buffer.concat([content, vector(signature)])), [
    user,
    bot,
  ]);

  if (!commit || !welcome) throw new Error("Missing DAVE group response");
  peer.processCommit(commit);

  return { peer, sender, welcome };
}

export function openPacket(packet: Buffer, key: Buffer, aes: boolean) {
  const header = packet.subarray(0, 12);
  const nonce = Buffer.alloc(aes ? 12 : 24);
  packet.copy(nonce, 0, packet.length - 4);

  if (!aes) return Buffer.from(xchacha20poly1305(key, nonce, header).decrypt(packet.subarray(12, -4)));
  const cipher = createDecipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(header);
  cipher.setAuthTag(packet.subarray(-20, -4));

  return Buffer.concat([cipher.update(packet.subarray(12, -20)), cipher.final()]);
}

export async function voicePacket(peer: DAVESession, key: Buffer, aes: boolean) {
  const encoder = await createEncoder({ sampleRate: 48_000, channels: 1, frameSize: 960 });

  try {
    const pcm = Int16Array.from({ length: 960 }, (_, index) => 1000 * Math.sin(index / 10));
    const data = peer.encryptOpus(Buffer.from(encoder.encode(pcm)));
    const header = Buffer.of(0x80, 120, 0, 1, 0, 0, 0, 0, 0, 0, 0, 42);
    const nonce = Buffer.alloc(aes ? 12 : 24);
    nonce.writeUInt32BE(0x10000);
    const suffix = nonce.subarray(0, 4);

    if (!aes) return Buffer.concat([header, xchacha20poly1305(key, nonce, header).encrypt(data), suffix]);
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(header);

    return Buffer.concat([header, cipher.update(data), cipher.final(), cipher.getAuthTag(), suffix]);
  } finally {
    encoder.free();
  }
}
