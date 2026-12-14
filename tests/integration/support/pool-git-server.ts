import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { Server, utils, type Connection, type ServerChannel } from "ssh2";
import { ed25519KeyPair } from "../../../apps/gateway/src/core/ssh-keys.ts";

function publicKey(text: string) {
  const parsed = utils.parseKey(text);

  if (parsed instanceof Error || parsed.isPrivateKey()) throw new Error("Expected an SSH public key");

  return parsed;
}

async function uploadPack(channel: ServerChannel, origin: string) {
  const child = spawn("git", ["upload-pack", origin]);
  // An advertisement-only client can disconnect without negotiating a pack.
  child.stdin.on("error", () => {});
  channel.on("error", () => child.kill());
  channel.once("close", () => child.kill());
  channel.pipe(child.stdin);
  child.stdout.pipe(channel, { end: false });
  child.stderr.pipe(channel.stderr, { end: false });
  await once(child, "close");

  if (!channel.destroyed) {
    channel.exit(child.exitCode ?? 1);
    channel.end();
  }
}

/** A loopback SSH endpoint with one authorized deploy key and one read-only repository. */
export async function startPoolGitServer(origin: string, authorizedKey: string) {
  const deploy = publicKey(authorizedKey);
  const host = ed25519KeyPair("");
  const digest = createHash("sha256").update(publicKey(host.public).getPublicSSH()).digest("base64");
  const connections = new Set<Connection>();
  const uploads: Promise<void>[] = [];
  let attempts = 0;
  let beforeUpload: (() => Promise<void>) | undefined;

  const server = new Server({ hostKeys: [host.private] }, (connection) => {
    connections.add(connection);
    connection.once("close", () => connections.delete(connection));
    connection.on("error", () => {});
    connection.on("authentication", (auth) => {
      attempts++;

      if (
        auth.method === "publickey" &&
        auth.username === "git" &&
        deploy.getPublicSSH().equals(auth.key.data) &&
        (!auth.signature || (auth.blob && deploy.verify(auth.blob, auth.signature, auth.hashAlgo) === true))
      )
        auth.accept();
      else auth.reject(["publickey"]);
    });
    connection.on("session", (open) => {
      open().on("exec", (accept, reject, request) => {
        // Never pass the received command or path to a shell.
        if (request.command !== "git-upload-pack '/org/repo.git'") return reject();
        const channel = accept();
        const hook = beforeUpload;
        beforeUpload = undefined;
        const upload = hook ? hook().then(() => uploadPack(channel, origin)) : uploadPack(channel, origin);
        uploads.push(upload);
        void upload.catch(() => channel.close());
      });
    });
  });

  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;
  // SAFETY: listening on a TCP host and port guarantees AddressInfo.
  const { port } = server.address() as AddressInfo;

  return {
    url: `ssh://git@127.0.0.1:${port}/org/repo.git`,
    fingerprint: "SHA256:" + digest.replace(/=+$/, ""),
    get attempts() {
      return attempts;
    },
    beforeNextUpload(callback: () => Promise<void>) {
      beforeUpload = callback;
    },
    async close() {
      const closed = once(server, "close");
      server.close();

      for (const connection of connections) connection.end();
      await closed;
      await Promise.all(uploads);
    },
  };
}
