import { execFile, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, isIP, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { checkServerIdentity, connect } from "node:tls";
import type { DockerRun } from "@canopy/process-governor/docker-pool";
import { Client } from "ssh2";
import type { ManagedAccess } from "../driver.ts";

function openSsh(local: Socket, { settings, credentials }: ManagedAccess) {
  const host = settings["host"];
  const username = settings["user"];
  const privateKey = credentials["identity"];

  if (!host || !username || !privateKey) throw new Error("Missing Docker SSH settings.");
  const client = new Client();

  const fail = () => {
    local.destroy();
  };

  local.once("close", () => client.destroy());
  client.on("error", fail);
  client.once("close", fail);
  client.once("ready", () => {
    if (local.destroyed) return;
    client.exec("docker system dial-stdio", (error, channel) => {
      if (error) return fail();
      channel.on("error", fail);
      channel.stderr.on("error", fail);

      if (local.destroyed) {
        channel.destroy();

        return;
      }

      // Once open, ssh2 ends the channel on disconnect. Let buffered output drain.
      client.off("close", fail);
      let bytes = 0;
      channel.stderr.on("data", (chunk: Buffer) => {
        bytes += chunk.length;

        if (bytes > 64 * 1024) fail();
      });
      channel.once("exit", (code) => {
        if (code !== 0) fail();
      });
      local.pipe(channel);
      channel.pipe(local);
    });
  });
  client.connect({
    host,
    port: Number(settings["port"] ?? 22),
    username,
    privateKey,
    readyTimeout: 10_000,
    authHandler: ["publickey"],
    hostVerifier: (raw: Buffer) =>
      !local.destroyed &&
      "SHA256:" + createHash("sha256").update(raw).digest("base64").replace(/=$/, "") === settings["hostFingerprint"],
  });
}

function openTls(local: Socket, { settings, credentials }: ManagedAccess) {
  const host = settings["host"];
  const ca = credentials["caCertificate"];
  const cert = credentials["clientCertificate"];
  const key = credentials["clientKey"];

  if (!host || !ca || !cert || !key) throw new Error("Missing Docker TLS settings.");

  const remote = connect({
    host,
    port: Number(settings["port"] ?? 2376),
    ...(!isIP(host) && { servername: host }),
    ca,
    cert,
    key,
    minVersion: "TLSv1.2",
    rejectUnauthorized: true,
    checkServerIdentity: (_, peer) => checkServerIdentity(host, peer),
  });

  remote.allowHalfOpen = true;
  local.once("close", () => remote.destroy());
  remote.on("error", () => local.destroy());
  remote.once("close", () => {
    if (!remote.readableEnded) local.destroy();
  });
  remote.once("secureConnect", () => {
    if (local.destroyed || !remote.authorized) {
      remote.destroy();

      return;
    }

    local.pipe(remote);
    remote.pipe(local);
  });
}

async function command(
  directory: string,
  access: ManagedAccess,
  signal: AbortSignal | undefined,
  [args, input, timeoutMs = 45_000]: Parameters<DockerRun>,
) {
  const path = join(directory, "docker.sock");

  // Avoid truncating sun_path and binding outside the private directory.
  if (Buffer.byteLength(path) >= 104) throw new Error("The Docker socket path is too long.");

  const cancelled = new Error("The remote Docker command was cancelled.");

  if (signal?.aborted) throw cancelled;
  const result = Promise.withResolvers<string>();
  const fail = () => result.reject(new Error("The remote Docker command failed. Check the connection and image."));
  const cancel = () => result.reject(cancelled);
  const sockets = new Set<Socket>();
  let child: ChildProcess | undefined;
  let connections = 0;

  // Docker opens multiple HTTP connections. For exec -i, EOF on stdin must still allow the reply to drain.
  const server = createServer({ allowHalfOpen: true }, (local) => {
    local.on("error", () => local.destroy());
    sockets.add(local);
    local.once("close", () => sockets.delete(local));

    try {
      if (++connections > 16) return fail();

      if (access.settings["dockerHost"] === "ssh") openSsh(local, access);
      else if (access.settings["dockerHost"] === "tls") openTls(local, access);
      else fail();
    } catch {
      fail();
    }
  });

  server.on("error", fail);
  const timer = setTimeout(() => result.reject(new Error("The remote Docker command timed out.")), timeoutMs);
  signal?.addEventListener("abort", cancel, { once: true });

  try {
    server.listen(path, () => {
      if (!server.listening) return;

      try {
        child = execFile(
          "docker",
          ["--config", directory, "--host", "unix://" + path, ...args],
          {
            env: { PATH: process.env["PATH"] ?? "", HOME: directory },
            maxBuffer: 64 * 1024,
            killSignal: "SIGKILL",
          },
          (error, stdout) => {
            // Process errors and diagnostics can include enrollment input or remote replies.
            if (error || !connections) fail();
            else result.resolve(stdout.trim());
          },
        );
        child.stdin?.on("error", fail);
        child.stdin?.end(input);
      } catch {
        fail();
      }
    });

    return await result.promise;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
    server.close();

    for (const socket of sockets) socket.destroy();

    if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    child?.stdin?.destroy();
    child?.stdout?.destroy();
    child?.stderr?.destroy();
  }
}

export function remoteDockerRun(access: ManagedAccess, signal?: AbortSignal): DockerRun {
  return async (...args) => {
    // node:net cannot set an owner-only ACL on a Windows named pipe.
    if (process.platform === "win32") throw new Error("Remote Docker needs a gateway with Unix socket support.");

    // mkdtemp creates the socket and CLI config parent with mode 0700.
    const directory = await mkdtemp(resolve(tmpdir(), "canopy-docker-"));

    try {
      return await command(directory, access, signal, args);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  };
}
