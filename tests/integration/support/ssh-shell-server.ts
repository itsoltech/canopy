import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { userInfo } from "node:os";
import { join } from "node:path";
import { Server, utils, type Connection, type ServerChannel } from "ssh2";
import { ed25519KeyPair } from "../../../apps/gateway/src/core/ssh-keys.ts";

async function serveShell(channel: ServerChannel, cwd: string) {
  const child = spawn("/bin/sh", ["-s"], { cwd, env: { HOME: cwd, PATH: "/usr/bin:/bin" } });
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

/** Real OpenSSH transport with isolated host trust, client identity and server working directory. */
export async function startShellServer(ssh: string, dataDir: string, cwd: string) {
  const user = userInfo().username;
  const host = ed25519KeyPair("");
  const key = ed25519KeyPair("");
  const client = utils.parseKey(key.public);

  if (client instanceof Error) throw client;
  const wrapper = join(dataDir, "ssh");
  writeFileSync(join(dataDir, "identity"), key.private, { mode: 0o600 });
  writeFileSync(
    wrapper,
    `#!/bin/sh
exec "${ssh}" -oUserKnownHostsFile=./known_hosts -oGlobalKnownHostsFile=/dev/null -oIdentitiesOnly=yes -oIdentityAgent=none -i ./identity "$@"
`,
    { mode: 0o700 },
  );
  const connections = new Set<Connection>();
  const shells: Promise<void>[] = [];
  let attempts = 0;
  let authenticated = 0;

  const server = new Server({ hostKeys: [host.private] }, (connection) => {
    attempts++;
    connections.add(connection);
    connection.once("close", () => connections.delete(connection));
    connection.on("error", () => {});
    connection.on("authentication", (auth) => {
      if (
        auth.method === "publickey" &&
        auth.username === user &&
        client.getPublicSSH().equals(auth.key.data) &&
        (!auth.signature || (auth.blob && client.verify(auth.blob, auth.signature, auth.hashAlgo) === true))
      )
        auth.accept();
      else auth.reject(["publickey"]);
    });
    connection.on("ready", () => {
      authenticated++;
      connection.on("session", (open) => {
        open().on("exec", (accept, reject, request) => {
          if (request.command !== "exec /bin/sh -s") return reject();
          const channel = accept();
          const shell = serveShell(channel, cwd);
          shells.push(shell);
          void shell.catch(() => channel.close());
        });
      });
    });
  });

  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;
  // SAFETY: listening on a TCP host and port guarantees AddressInfo.
  const { port } = server.address() as AddressInfo;

  function trustHost(trusted: boolean) {
    const publicKey = trusted ? host.public : ed25519KeyPair("").public;
    writeFileSync(join(dataDir, "known_hosts"), `[127.0.0.1]:${port} ${publicKey}\n`);
  }

  trustHost(true);

  return {
    port,
    disconnect() {
      for (const connection of connections) connection.end();
    },
    user,
    wrapper,
    target: `${user}@127.0.0.1:${port}`,
    trustHost,
    get attempts() {
      return attempts;
    },
    get authenticated() {
      return authenticated;
    },
    async close() {
      const closed = once(server, "close");
      server.close();

      for (const connection of connections) connection.end();
      await closed;
      await Promise.all(shells);
    },
  };
}
