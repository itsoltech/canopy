import { createHmac } from "node:crypto";
import { isIPv6 } from "node:net";
import { Client, utils, type ServerHostKeyAlgorithm } from "ssh2";
import type { ManagedAccess } from "../../driver.ts";

const command = "/usr/local/libexec/canopy/proxmox.py";

const algorithms: ServerHostKeyAlgorithm[] = [
  "ssh-ed25519",
  "ecdsa-sha2-nistp256",
  "ecdsa-sha2-nistp384",
  "ecdsa-sha2-nistp521",
  "rsa-sha2-512",
  "rsa-sha2-256",
];

function matches(names: string, target: string) {
  // OpenSSH's hashed known_hosts format uses HMAC-SHA1 over the complete host/port name.
  const hash = /^\|1\|([a-zA-Z0-9+/]{27}=)\|([a-zA-Z0-9+/]{27}=)$/.exec(names);

  if (hash?.[1]) return createHmac("sha1", Buffer.from(hash[1], "base64")).update(target).digest("base64") === hash[2];

  return !/[!*?|]/.test(names) && names.toLowerCase().split(",").includes(target);
}

function connection({ settings, credentials, infrastructure }: ManagedAccess) {
  const address = settings["host"];
  const port = Number(settings["port"]);
  const username = settings["user"];
  const privateKey = credentials["identity"];
  const knownHosts = credentials["knownHosts"];

  if (
    infrastructure !== "proxmox" ||
    !address ||
    !username ||
    !privateKey ||
    !knownHosts ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  )
    throw new Error("Missing Proxmox SSH settings.");

  const host = isIPv6(address) ? new URL(`https://[${address}]`).hostname.slice(1, -1) : address.toLowerCase();
  const target = port === 22 ? host : `[${host}]:${port}`;
  const keys = new Map<string, string>();

  for (const line of knownHosts.split("\n")) {
    const [names, type, encoded] = line.trim().split(/\s+/, 3);

    // Never ignore a revocation or interpret a CA as an ordinary host key.
    if (names?.startsWith("@")) throw new Error("Use explicit Proxmox host keys.");

    if (!names || names.startsWith("#") || !type || !encoded || !matches(names, target)) continue;
    const key = utils.parseKey(type + " " + encoded);

    if (!(key instanceof Error) && key.getPublicSSH().toString("base64") === encoded) keys.set(encoded, type);
  }

  // The host may also offer a key of a higher priority type that the owner didn't pin.
  const types = new Set(keys.values());
  const serverHostKey = algorithms.filter((name) => types.has(name.startsWith("rsa-") ? "ssh-rsa" : name));

  if (!serverHostKey.length) throw new Error("Missing Proxmox host key.");

  return {
    host,
    port,
    username,
    privateKey: privateKey.replaceAll("\r\n", "\n"),
    algorithms: { serverHostKey },
    hostVerifier: (raw: Buffer) => keys.has(raw.toString("base64")),
  };
}

export async function runProxmox(access: ManagedAccess, data: string, timeout: number, signal?: AbortSignal) {
  const failure = new Error("Proxmox didn’t confirm the operation. Check the SSH connection and VM template.");

  if (signal?.aborted || Buffer.byteLength(data) > 16 * 1024) throw failure;
  const client = new Client();
  const result = Promise.withResolvers<string>();
  const fail = () => result.reject(failure);
  const timer = setTimeout(fail, timeout);
  signal?.addEventListener("abort", fail, { once: true });
  client.on("error", fail);
  client.once("close", fail);
  client.once("ready", () => {
    if (signal?.aborted) return fail();
    client.exec(command, (error, channel) => {
      if (error || signal?.aborted) return fail();
      let output = "";
      let stdout = 0;
      let stderr = 0;
      let success = false;
      channel.on("error", fail);
      channel.stderr.on("error", fail);
      channel.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.length;

        if (stderr > 4096) fail();
      });
      channel.on("data", (chunk: Buffer) => {
        stdout += chunk.length;

        if (stdout > 4096) return fail();
        output += chunk.toString();
      });
      channel.once("exit", (code) => {
        success = code === 0;
      });
      channel.once("close", () => {
        if (success) result.resolve(output);
        else fail();
      });
      channel.end(data);
    });
  });

  try {
    client.connect({
      ...connection(access),
      authHandler: ["publickey"],
      readyTimeout: 5000,
      keepaliveInterval: 10_000,
      keepaliveCountMax: 2,
    });

    return await result.promise;
  } catch {
    // Key parsing errors, SSH diagnostics and remote replies may contain credentials.
    throw failure;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", fail);
    client.destroy();
  }
}
