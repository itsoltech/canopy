import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, rmSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { pinnedCertificate } from "@canopy/transport";
import launcher from "./pool-network-daemon.js.txt" with { type: "text" };

interface Route {
  host: string;
  port: string;
  fingerprint: string;
}

const loopback = { host: "127.0.0.1", port: 9443 };
const origin = `https://${loopback.host}:${loopback.port}`;

async function verified(route: Route, timeout: number) {
  const limit = AbortSignal.timeout(timeout);

  do {
    try {
      await pinnedCertificate(origin, route.fingerprint, limit);

      return true;
    } catch {
      if (!limit.aborted) await Bun.sleep(250);
    }
  } while (!limit.aborted);

  return false;
}

// Only the private control socket knows the route. Never give an existing process a new key.
export async function reuseRelay(directory: string, route: Route) {
  const unix = directory + "/relay.sock";

  if (!existsSync(unix)) return false;

  const control = (method: string) =>
    fetch("http://localhost/", { unix, method, signal: AbortSignal.timeout(1500), redirect: "error" });

  try {
    const current = await (await control("GET")).text();

    if (current === JSON.stringify(route) && (await verified(route, 5000))) return true;

    await (await control("POST")).text();

    for (let i = 0; i < 40 && existsSync(unix); i++) await Bun.sleep(50);
  } catch {
    // A cold boot may leave a socket inode. Only a process that binds the relay port may remove it.
  }

  return false;
}

interface Cli {
  directory: string;
  command: [string, ...string[]];
}

function forward(socket: Socket, cli: Cli, route: Route, clients: Set<ChildProcess>) {
  const [file, ...args] = cli.command;

  const child = spawn(file, [...args, "nc", route.host, route.port], {
    env: { HOME: cli.directory },
    stdio: ["pipe", "pipe", "ignore"],
  });

  clients.add(child);
  const close = () => socket.destroy();

  socket.once("error", close);
  socket.once("close", () => child.kill("SIGKILL"));
  child.once("error", close);
  child.once("close", () => clients.delete(child));
  child.stdin.once("error", close);
  child.stdout.once("error", close);
  child.stdout.pipe(socket);
  socket.pipe(child.stdin);
}

function daemon(directory: string, socket: string) {
  return Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      "--config=/dev/null",
      "-e",
      launcher,
      String(process.pid),
      "/usr/local/bin/tailscaled",
      "--tun=userspace-networking",
      "--state=mem:",
      "--socket=" + socket,
      "--no-logs-no-support",
    ],
    { env: { BUN_BE_BUN: "1" }, cwd: directory, stdio: ["ignore", "ignore", "ignore"] },
  );
}

export async function joinPoolTailnet(cli: Cli, key: string) {
  const up = Bun.spawn(
    [
      ...cli.command,
      "up",
      "--auth-key=file:/dev/stdin",
      "--hostname=canopy-" + crypto.randomUUID(),
      "--accept-dns=false",
      "--accept-routes=false",
      "--shields-up",
      "--timeout=30s",
    ],
    {
      cwd: cli.directory,
      env: { HOME: cli.directory },
      // On Linux Bun backs byte-array stdin with a memfd. Its socketpair "pipe" cannot be
      // reopened as /dev/stdin by the CLI.
      stdin: Buffer.from(key + "\n"),
      stdout: "ignore",
      stderr: "ignore",
    },
  );

  const stop = () => up.kill("SIGKILL");
  process.once("exit", stop);
  const code = await up.exited;
  process.off("exit", stop);

  if (code !== 0) throw new Error("Tailnet join failed");
}

export async function serveRelay(directory: string, route: Route, key: string) {
  const socket = directory + "/daemon.sock";
  const unix = directory + "/relay.sock";
  const cli: Cli = { directory, command: ["/usr/local/bin/tailscale", "--socket=" + socket] };
  const clients = new Set<ChildProcess>();
  let joined = false;

  const relay = createServer((client) => {
    if (joined && clients.size < 32) forward(client, cli, route, clients);
    else client.destroy();
  });

  relay.listen({ ...loopback, exclusive: true });
  await once(relay, "listening");
  rmSync(unix, { force: true });
  rmSync(socket, { force: true });

  const node = daemon(directory, socket);
  const stop = () => process.exit(1);

  process.once("exit", () => {
    for (const client of clients) client.kill("SIGKILL");
    node.kill("SIGKILL");
    rmSync(unix, { force: true });
    rmSync(socket, { force: true });
  });
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  void node.exited.then(() => {
    if (!joined) stop();
  }, stop);

  for (let i = 0; i < 100 && !existsSync(socket); i++) await Bun.sleep(50);

  if (!existsSync(socket)) throw new Error("Missing daemon socket");

  await joinPoolTailnet(cli, key);
  joined = true;

  if (!(await verified(route, 12_000))) throw new Error("Relay TLS verification failed");

  Bun.serve({
    unix,
    fetch(request) {
      if (request.method === "POST") {
        setImmediate(stop);

        return new Response(null);
      }

      return new Response(JSON.stringify(route));
    },
  });

  return node;
}
