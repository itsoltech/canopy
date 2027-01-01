import "reflect-metadata";
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer as tcpServer, type AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { createServer } from "node:tls";
import { BasicConstraintsExtension, SubjectAlternativeNameExtension, X509CertificateGenerator } from "@peculiar/x509";
import { Server, utils } from "ssh2";
import { ed25519KeyPair } from "../../apps/gateway/src/core/ssh-keys.ts";
import { remoteDockerRun } from "../../apps/gateway/src/worker-pools/drivers/docker-remote.ts";

// Use the real CLI against a loopback fixture. No Docker daemon or registry is needed.
const dockerTest = test.skipIf(process.platform === "win32" || !Bun.which("docker"));
const version = ["version", "--format", "{{.Server.Os}}"];
const host = "127.0.0.1";

function engine(stream: Duplex) {
  let request = "";
  stream.on("data", (chunk: Buffer) => {
    request += chunk.toString();

    if (!request.includes("\r\n\r\n")) return;
    const body = request.includes("/version ") ? JSON.stringify({ Os: "fixture" }) : "";
    request = "";
    stream.write(`HTTP/1.1 200 OK\r\nAPI-Version: 1.48\r\nContent-Length: ${body.length}\r\n\r\n${body}`);
  });
}

function publicKey(text: string) {
  const key = utils.parseKey(text);

  if (key instanceof Error) throw new Error("Invalid test key.");

  return key;
}

dockerTest("Docker SSH checks the exact host key before authentication and only requests dial-stdio", async () => {
  const serverKey = ed25519KeyPair("");
  const identity = ed25519KeyPair("");
  const authorized = publicKey(identity.public);
  const commands: string[] = [];
  let attempts = 0;

  const server = new Server({ hostKeys: [serverKey.private] }, (connection) => {
    connection.on("error", () => {});
    connection.on("authentication", (auth) => {
      attempts++;

      if (
        auth.method === "publickey" &&
        auth.username === "worker" &&
        authorized.getPublicSSH().equals(auth.key.data) &&
        (!auth.signature || (auth.blob && authorized.verify(auth.blob, auth.signature, auth.hashAlgo) === true))
      )
        auth.accept();
      else auth.reject(["publickey"]);
    });
    connection.on("session", (open) => {
      open().on("exec", (accept, reject, request) => {
        commands.push(request.command);

        if (request.command !== "docker system dial-stdio") return reject();
        engine(accept());
      });
    });
  });

  const ready = once(server, "listening");
  server.listen(0, host);
  await ready;
  // SAFETY: listening on a TCP host and port guarantees AddressInfo.
  const port = String((server.address() as AddressInfo).port);

  function run(key: string) {
    const digest = createHash("sha256").update(publicKey(key).getPublicSSH()).digest("base64");

    const settings = {
      dockerHost: "ssh",
      user: "worker",
      host,
      port,
      hostFingerprint: "SHA256:" + digest.slice(0, -1),
    };

    return remoteDockerRun({ infrastructure: "docker", settings, credentials: { identity: identity.private } })(
      version,
    );
  }

  try {
    await expect(run(identity.public)).rejects.toThrow("remote Docker command failed");
    expect(attempts).toBe(0);
    expect(await run(serverKey.public)).toBe("fixture");
    expect(commands).toContain("docker system dial-stdio");
  } finally {
    const closed = once(server, "close");
    server.close();
    await closed;
  }
});

async function certificate(ip: string) {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);

  const cert = await X509CertificateGenerator.createSelfSigned({
    name: `CN=${ip}`,
    keys,
    signingAlgorithm: { name: "ECDSA", hash: "SHA-256" },
    extensions: [new BasicConstraintsExtension(true), new SubjectAlternativeNameExtension([{ type: "ip", value: ip }])],
  });

  const key = Buffer.from(await crypto.subtle.exportKey("pkcs8", keys.privateKey)).toString("base64");

  return { cert: cert.toString("pem"), key: `-----BEGIN PRIVATE KEY-----\n${key}\n-----END PRIVATE KEY-----\n` };
}

dockerTest(
  "Docker TLS verifies the host and CA before forwarding requests and presents the client certificate",
  async () => {
    const client = await certificate(host);

    for (const ip of ["127.0.0.2", host]) {
      const remote = await certificate(ip);
      let requests = 0;

      const server = createServer(
        { ...remote, ca: client.cert, requestCert: true, rejectUnauthorized: true },
        (stream) => {
          if (!stream.authorized) {
            stream.destroy();

            return;
          }

          stream.once("data", () => requests++);
          engine(stream);
        },
      );

      server.listen(0, host);
      await once(server, "listening");
      // SAFETY: listening on a TCP host and port guarantees AddressInfo.
      const port = String((server.address() as AddressInfo).port);
      const settings = { dockerHost: "tls", host, port };

      function run(caCertificate: string) {
        const credentials = { caCertificate, clientCertificate: client.cert, clientKey: client.key };

        return remoteDockerRun({ infrastructure: "docker", settings, credentials })(version);
      }

      try {
        if (ip !== host) {
          await expect(run(remote.cert)).rejects.toThrow("remote Docker command failed");
          expect(requests).toBe(0);
        } else {
          await expect(run(client.cert)).rejects.toThrow("remote Docker command failed");
          expect(requests).toBe(0);
          expect(await run(remote.cert)).toBe("fixture");
          expect(requests).toBeGreaterThan(0);
        }
      } finally {
        const closed = once(server, "close");
        server.close();
        await closed;
      }
    }
  },
);

dockerTest("cancelling Docker during the TLS handshake disconnects the pending peer", async () => {
  const client = await certificate(host);
  const controller = new AbortController();
  const disconnected = Promise.withResolvers<void>();

  const server = tcpServer((socket) => {
    socket.once("close", () => disconnected.resolve());
    socket.once("data", () => controller.abort());
  });

  server.listen(0, host);
  await once(server, "listening");
  // SAFETY: listening on a TCP host and port guarantees AddressInfo.
  const port = String((server.address() as AddressInfo).port);
  const settings = { dockerHost: "tls", host, port };
  const credentials = { caCertificate: client.cert, clientCertificate: client.cert, clientKey: client.key };
  const run = remoteDockerRun({ infrastructure: "docker", settings, credentials }, controller.signal);

  try {
    await expect(run(version)).rejects.toThrow("remote Docker command was cancelled");
    await disconnected.promise;
  } finally {
    server.close();
  }
});
