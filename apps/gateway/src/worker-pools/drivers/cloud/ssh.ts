import { createHmac, timingSafeEqual } from "node:crypto";
import { Client } from "ssh2";
import { publicIpv4 } from "../../../network/public-ipv4.ts";
import type { Allocation } from "./identity.ts";

export function deadline(signal: AbortSignal | undefined, milliseconds: number) {
  const limit = AbortSignal.timeout(milliseconds);

  return signal ? AbortSignal.any([signal, limit]) : limit;
}

// Bound the whole operation, including a stream whose remote end never sends EOF.
export async function exchange<T>(
  client: Client,
  signal: AbortSignal,
  run: (done: (value: T) => void, fail: () => void) => void,
) {
  signal.throwIfAborted();
  const result = Promise.withResolvers<T>();
  const fail = () => result.reject(new Error("The cloud worker SSH session failed."));
  signal.addEventListener("abort", fail, { once: true });
  client.once("close", fail);
  client.once("error", fail);

  try {
    run(result.resolve, fail);

    return await result.promise;
  } finally {
    signal.removeEventListener("abort", fail);
    client.off("close", fail);
    client.off("error", fail);
  }
}

export function execute(
  client: Client,
  command: "identity" | "prepare" | "start" | "enroll",
  input: string,
  signal: AbortSignal,
) {
  return exchange<string>(client, signal, (done, fail) => {
    client.exec(command, (err, channel) => {
      if (err) return fail();
      let output = "";
      let success = false;
      channel.on("error", fail);
      channel.stderr.on("error", fail);
      channel.stderr.resume();
      channel.on("data", (chunk: Buffer) => {
        if (output.length + chunk.length > 128) return fail();
        output += chunk.toString("ascii");
      });
      channel.once("exit", (code: number) => {
        success = code === 0;
      });
      channel.once("close", () => (success ? done(output) : fail()));
      channel.end(input);
    });
  });
}

export function verifyHost(proof: string, host: string, received: string) {
  const expected = createHmac("sha256", Buffer.from(proof, "hex")).update(host).digest("hex");

  return /^[a-f0-9]{64}$/.test(received) && timingSafeEqual(Buffer.from(expected), Buffer.from(received));
}

export async function openSsh(value: Allocation, address: string, signal: AbortSignal) {
  if (!publicIpv4(address)) throw new Error("Cloud workers need a public IPv4 address.");

  return authenticateSsh(value, address, 22, signal);
}

export async function authenticateSsh(value: Allocation, address: string, port: number, signal: AbortSignal) {
  const client = new Client();
  client.on("error", () => client.destroy());

  try {
    const host = await exchange<string>(client, signal, (done) => {
      let key = "";
      client.once("ready", () => done(key));
      client.connect({
        host: address,
        port,
        username: "root",
        privateKey: value.privateKey,
        algorithms: { serverHostKey: ["ssh-ed25519"] },
        readyTimeout: 8000,
        keepaliveInterval: 15000,
        keepaliveCountMax: 3,
        hostVerifier(raw: Buffer) {
          key = raw.toString("base64");

          // First contact can request only the proof, with no secrets on stdin.
          return !value.host || value.host === key;
        },
      });
    });

    if (!value.host) {
      const received = await execute(client, "identity", "", signal);

      if (!verifyHost(value.proof, host, received)) throw new Error("The cloud worker host proof did not match.");
    }

    return { client, host };
  } catch (error) {
    client.destroy();
    throw error;
  }
}
