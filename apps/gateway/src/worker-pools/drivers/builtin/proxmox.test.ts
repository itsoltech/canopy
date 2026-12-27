import { parseObject, type JsonObject } from "@canopy/domain/json";
import { expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { Server, utils, type ServerChannel } from "ssh2";
import { ed25519KeyPair } from "../../../core/ssh-keys.ts";
import type { PoolTemplate } from "../../driver.ts";
import { proxmox } from "./proxmox.ts";

const resource = crypto.randomUUID();
const limits = { image: "9000", size: "", cpus: 2, memoryMb: 4096, ttlMinutes: 45 };
const fingerprint = "ab".repeat(32);
const gatewayUrl = "https://gateway.example.test";

const template: PoolTemplate = {
  id: "proxmox",
  name: "Proxmox",
  driver: "external",
  command: "/untrusted/command",
  provider: "codex",
  profileId: "build",
  projectIds: [],
  hourlyUsd: 0,
  gatewayUrl,
  fingerprint,
  ...limits,
};

function success(stream: ServerChannel) {
  stream.exit(0);
  stream.end();
}

// Only the hypervisor is simulated. The gateway must negotiate SSH, authenticate and send
// one request through the restricted command without relying on a local executable.
async function node(reply: (stream: ServerChannel, request: JsonObject) => void = success) {
  const hostKey = ed25519KeyPair("");
  const alternate = utils.generateKeyPairSync("ecdsa", { bits: 256 });
  const identity = ed25519KeyPair("");
  const authorized = utils.parseKey(identity.public);

  if (authorized instanceof Error) throw new Error("Invalid test key.");
  const requests: JsonObject[] = [];
  let attempts = 0;
  const host = "127.0.0.1";
  const user = "worker";

  const server = new Server({ hostKeys: [hostKey.private, alternate.private] }, (client) => {
    client.on("error", () => {});
    client.on("authentication", (auth) => {
      attempts++;

      if (
        auth.method === "publickey" &&
        auth.username === user &&
        authorized.getPublicSSH().equals(auth.key.data) &&
        (!auth.signature || (auth.blob && authorized.verify(auth.blob, auth.signature, auth.hashAlgo) === true))
      )
        auth.accept();
      else auth.reject(["publickey"]);
    });
    client.on("session", (open) => {
      open().on("exec", (accept, reject, request) => {
        if (request.command !== "/usr/local/libexec/canopy/proxmox.py") return reject();
        const stream = accept();
        let data = "";
        stream.on("data", (chunk: Buffer) => {
          data += chunk.toString();
        });
        stream.on("end", () => {
          if (!data.endsWith("\n") || data.includes("PRIVATE KEY")) return stream.close();
          const message = parseObject(data);
          requests.push(message);
          reply(stream, message);
        });
      });
    });
  });

  const listening = once(server, "listening");
  server.listen(0, host);
  await listening;
  // SAFETY: listening on a TCP host and port guarantees AddressInfo.
  const port = String((server.address() as AddressInfo).port);
  const target = `[${host}]:${port}`;
  const credentials = { identity: identity.private, knownHosts: target + " " + hostKey.public };

  return {
    target,
    publicKey: hostKey.public,
    alternate: alternate.public,
    access: { infrastructure: "proxmox", settings: { user, host, port }, credentials },
    requests,
    attempts: () => attempts,
    async [Symbol.asyncDispose]() {
      const closed = once(server, "close");
      server.close();
      await closed;
    },
  };
}

test("Proxmox checks the host and port before authentication and accepts a hashed OpenSSH entry", async () => {
  await using remote = await node();
  const { target, access, publicKey } = remote;
  const other = ed25519KeyPair("").public;

  for (const knownHosts of [
    "127.0.0.1 " + publicKey,
    "* " + publicKey,
    `#comment,${target} ${publicKey}`,
    `${target} ${other}\nexample.test ${publicKey}`,
    `${target} ${publicKey}\n@revoked * ${publicKey}`,
  ]) {
    access.credentials.knownHosts = knownHosts;
    await expect(proxmox(template, access).probe!()).rejects.toThrow("Check the SSH keys");
  }

  expect(remote.attempts()).toBe(0);
  const salt = Buffer.alloc(20, 1);
  const hash = createHmac("sha1", salt).update(target).digest("base64");
  // Only the ECDSA host key is trusted even though SSH prefers the node's Ed25519 key.
  access.credentials.knownHosts = `|1|${salt.toString("base64")}|${hash} ${remote.alternate}`;
  const driver = proxmox(template, access);
  await driver.probe!();
  await driver.enroll(resource, "invitation");
  const common = { version: 1, poolId: "proxmox", ...limits };

  expect(remote.requests).toEqual([
    { ...common, action: "probe", resource: expect.stringMatching(/^[a-f0-9-]{36}$/) },
    { ...common, action: "enroll", resource, token: "invitation", gatewayUrl, fingerprint },
  ]);
});

test("Proxmox v2 only forwards the Tailscale key for enrollment and resume, and checks the pin", async () => {
  await using remote = await node((stream, request) => {
    if (request["action"] === "inspect") stream.write('{"state":"pending"}\n');
    success(stream);
  });

  const driver = proxmox({ ...template, tailscale: true }, remote.access);
  const tailscale = { gatewayUrl: "https://100.64.0.1:7443", fingerprint, key: "tskey-auth-test" };
  const resume = { ...tailscale, key: "tskey-auth-resume" };
  await driver.probe!();
  await expect(driver.start(resource)).rejects.toThrow("Tailscale");
  await expect(driver.start(resource, { ...tailscale, gatewayUrl })).rejects.toThrow("Tailscale");
  await expect(proxmox(template, remote.access).start(resource, tailscale)).rejects.toThrow("Tailscale");
  await expect(driver.enroll(resource, "invitation", { ...tailscale, fingerprint: "12".repeat(32) })).rejects.toThrow(
    "Tailscale",
  );
  await expect(driver.create(resource)).resolves.toBe(resource);
  await driver.enroll(resource, "invitation", tailscale);
  await driver.stop(resource);
  await driver.start(resource, resume);
  await expect(driver.inspect(resource)).resolves.toBe("pending");
  await driver.destroy(resource);
  const common = { version: 2, poolId: "proxmox", resource, ...limits };

  expect(remote.requests).toEqual([
    { ...common, action: "probe", resource: expect.stringMatching(/^[a-f0-9-]{36}$/) },
    { ...common, action: "create" },
    { ...common, action: "enroll", token: "invitation", gatewayUrl: "https://127.0.0.1:9443", fingerprint, tailscale },
    { ...common, action: "stop" },
    { ...common, action: "start", tailscale: resume },
    { ...common, action: "inspect" },
    { ...common, action: "destroy" },
  ]);
});

test("Proxmox keeps a lost create recoverable by UUID and propagates cleanup refusal without diagnostics", async () => {
  await using remote = await node((stream, request) => {
    if (request["action"] === "create") {
      stream.end();

      return;
    }

    stream.stderr.write("private diagnostic");

    if (request["action"] === "inspect") stream.write('{"state":"missing"}');
    stream.exit(1);
    stream.end();
  });

  const driver = proxmox(template, remote.access);
  const rejected = /^Proxmox didn’t confirm the operation\. Check the SSH connection and VM template\.$/;
  await expect(driver.create(resource)).rejects.toThrow(rejected);
  await expect(driver.inspect(resource)).rejects.toThrow(rejected);
  await expect(driver.destroy(resource)).rejects.toThrow(rejected);
  await expect(driver.destroy("9000")).rejects.toThrow("Invalid pool job ID");
  expect(remote.requests.map((request) => [request["action"], request["resource"]])).toEqual([
    ["create", resource],
    ["inspect", resource],
    ["destroy", resource],
  ]);
});

test("Proxmox rejects excess state fields, oversized responses and output echoing enrollment input", async () => {
  let output = '{"state":"missing","detail":"private"}';

  await using remote = await node((stream) => {
    stream.write(output);
    success(stream);
  });

  const driver = proxmox(template, remote.access);
  await expect(driver.inspect(resource)).rejects.toThrow(/^Proxmox returned an invalid VM state\.$/);
  output = '{"state":"missing"}' + " ".repeat(4096);
  await expect(driver.inspect(resource)).rejects.toThrow("Proxmox didn’t confirm");
  output = "invitation";
  await expect(driver.enroll(resource, output)).rejects.toThrow(/^Unexpected Proxmox output\.$/);
});

test("cancelling a Proxmox request disconnects a stalled command", async () => {
  const controller = new AbortController();
  await using remote = await node(() => controller.abort(new Error("private reason")));
  const driver = proxmox(template, remote.access).withSignal!(controller.signal);
  await expect(driver.inspect(resource)).rejects.toThrow("Proxmox didn’t confirm");
  await expect(driver.destroy(resource)).rejects.toThrow("Proxmox didn’t confirm");
  expect(remote.requests).toHaveLength(1);
});
