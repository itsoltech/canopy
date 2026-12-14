import { lstatSync, mkdirSync, writeSync } from "node:fs";
import { validDockerNetwork } from "@canopy/process-governor/docker-pool";
import { Schema } from "effect";
import { workerCommand } from "./worker-command.ts";
import { reuseRelay, serveRelay } from "./pool-network-relay.ts";

const decode = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      key: Schema.String,
      gatewayUrl: Schema.String,
      fingerprint: Schema.String,
    }),
  ),
);

// Some sandbox SDKs keep command stdin open after writing the request.
async function request() {
  let input = Buffer.alloc(0);

  for await (const chunk of Bun.stdin.stream()) {
    if (chunk.length + input.length > 4096) break;

    input = Buffer.concat([input, chunk]);
    const end = input.indexOf(10);

    if (end < 0) continue;

    if (end !== input.length - 1) break;

    const config = decode(input.toString("utf8", 0, end), { onExcessProperty: "error" });

    // Every pool uses the same literal tailnet origin and credential format as Docker.
    if (!validDockerNetwork(config)) break;

    const url = new URL(config.gatewayUrl);
    const host = url.hostname.replace(/^\[|\]$/g, "");

    return { config, route: { host, port: url.port || "443", fingerprint: config.fingerprint } };
  }

  throw new Error("Expected one pool network request");
}

function privateDirectory() {
  const uid = process.getuid?.();
  const path = `/tmp/canopy-pool-network-${uid}`;

  mkdirSync(path, { mode: 0o700, recursive: true });

  const stat = lstatSync(path);

  if (!stat.isDirectory() || stat.uid !== uid || stat.mode & 0o077) throw new Error("Unsafe relay directory");

  return path;
}

async function start(directory: string, line: string) {
  const child = Bun.spawn([...workerCommand(), "pool-network-relay"], {
    cwd: "/",
    env: { HOME: directory },
    detached: true,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "ignore",
  });

  const stop = () => child.kill();
  process.once("exit", stop);

  try {
    await child.stdin.write(line);
    await child.stdin.end();

    const { value } = await child.stdout.getReader().read();

    if (value?.[0] !== 1) throw new Error("Relay failed to start");
    process.off("exit", stop);
    child.unref();
  } catch {
    stop();
    await child.exited;
    process.off("exit", stop);
    throw new Error("Relay failed to start");
  }
}

async function prepare(relay: boolean) {
  const { config, route } = await request();
  const directory = privateDirectory();

  if (relay) {
    const node = await serveRelay(directory, route, config.key);

    // A disconnected launcher must fail this write, tearing down the unclaimed relay.
    writeSync(1, new Uint8Array([1]));

    return node;
  }

  if (!(await reuseRelay(directory, route))) await start(directory, JSON.stringify(config) + "\n");

  return undefined;
}

export async function runPoolNetwork(relay: boolean): Promise<number> {
  const deadline = setTimeout(() => process.exit(1), 54_000);
  let node;

  try {
    node = await prepare(relay);
  } catch {
    // Decoder errors and CLI diagnostics may contain the one-time credential.
    return 1;
  } finally {
    clearTimeout(deadline);
  }

  // Release the setup deadline while the detached command monitors its daemon.
  return node?.exited ?? 0;
}
