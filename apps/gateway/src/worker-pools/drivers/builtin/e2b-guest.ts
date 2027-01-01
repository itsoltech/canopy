import { validDockerNetwork } from "@canopy/process-governor/docker-pool";
import { encodeEnvelope, readAllBytes, transformSplitEnvelope } from "@connectrpc/connect/protocol";
import { Schema } from "effect";
import type { PoolNetwork, PoolTemplate } from "../../driver.ts";
import { PoolNetworkError } from "../../network-error.ts";
import { enrollmentArgs, worker, workerConfig } from "../enrollment.ts";
import type { Send, Session } from "./e2b-api.ts";

const startEvent = Schema.Struct({ pid: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 0xffffffff })) });

// ProtoJSON omits a zero exitCode. A missing end event is still a failure.
const endEvent = Schema.Struct({
  exited: Schema.Literal(true),
  exitCode: Schema.optionalKey(Schema.Literal(0)),
  status: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.Literal("")),
});

const event = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      event: Schema.Struct({
        start: Schema.optionalKey(startEvent),
        end: Schema.optionalKey(endEvent),
        keepalive: Schema.optionalKey(Schema.JsonObject),
        data: Schema.optionalKey(Schema.JsonObject),
      }),
    }),
  ),
  { onExcessProperty: "error" },
);

const acknowledged = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Never)));

const trailer = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ error: Schema.optionalKey(Schema.Never) })),
);

function commands(box: Session, send: Send, signal?: AbortSignal) {
  const base = "https://sandbox." + (box.domain ?? "e2b.app") + "/process.Process/";

  const headers = {
    "Connect-Protocol-Version": "1",
    "E2b-Sandbox-Id": box.sandboxID,
    "E2b-Sandbox-Port": "49983",
    "X-Access-Token": box.envdAccessToken,
  };

  async function input(pid: number, line: string, parent: AbortSignal) {
    const stdin = Buffer.from(line + "\n").toString("base64");

    const response = await send(
      new Request(base + "SendInput", {
        method: "POST",
        redirect: "error",
        credentials: "omit",
        headers: { ...headers, "Content-Type": "application/json" },
        signal: AbortSignal.any([parent, AbortSignal.timeout(5_000)]),
        body: JSON.stringify({ process: { pid }, input: { stdin } }),
      }),
    );

    if (response.status !== 200 || !response.body) {
      await response.body?.cancel();
      throw new Error();
    }

    const data = await readAllBytes(response.body, 4096);
    acknowledged(Buffer.from(data).toString("utf8"));
  }

  return async function run(args: string[], line?: string, timeout?: number) {
    // Limit the HTTP handshake locally. An envd deadline on the detached worker would kill it later.
    const timer = AbortSignal.timeout(timeout ?? 10_000);
    const deadline = signal ? AbortSignal.any([signal, timer]) : timer;

    const process = {
      cmd: "/bin/sh",
      args: ["-c", 'exec "$@" >/dev/null 2>&1', "canopy", ...args],
      cwd: "/workspace",
      envs: { HOME: "/home/canopy" },
    };

    try {
      deadline.throwIfAborted();

      const response = await send(
        new Request(base + "Start", {
          method: "POST",
          redirect: "error",
          credentials: "omit",
          signal: deadline,
          headers: {
            ...headers,
            "Content-Type": "application/connect+json",
            Authorization: "Basic " + Buffer.from("canopy:").toString("base64"),
            "Keepalive-Ping-Interval": "50",
            ...(timeout && { "Connect-Timeout-Ms": String(timeout) }),
          },
          body: encodeEnvelope(0, Buffer.from(JSON.stringify({ process, stdin: line !== undefined }))),
        }),
      );

      if (
        response.status !== 200 ||
        !response.body ||
        response.headers.get("content-type")?.split(";")[0] !== "application/connect+json"
      ) {
        await response.body?.cancel();
        throw new Error();
      }

      let started = false;
      let exited = false;
      let bytes = 0;

      for await (const { flags, data } of transformSplitEnvelope(64 * 1024)(response.body)) {
        bytes += data.length + 5;

        if (bytes > 256 * 1024) throw new Error();

        const text = Buffer.from(data).toString("utf8");

        if (flags === 2 && exited) {
          trailer(text);

          return;
        }

        if (flags !== 0 || exited) throw new Error();
        const message = event(text).event;

        if (Object.keys(message).length !== 1) throw new Error();

        if (!started) {
          if (!message.start) throw new Error();

          // Closing the Start stream after the PID detaches the persistent worker.
          if (line === undefined) return;
          started = true;
          await input(message.start.pid, line, deadline);
        } else if (message.start) throw new Error();
        else if (message.end) exited = true;
      }

      throw new Error();
    } catch {
      throw new Error("E2B could not confirm the worker command.");
    }
  };
}

export function checkConnection(template: PoolTemplate, network?: PoolNetwork, token?: string) {
  if (
    network
      ? !template.tailscale || !validDockerNetwork(network) || network.fingerprint !== template.fingerprint
      : template.tailscale
  )
    throw new PoolNetworkError("Check the E2B worker’s Tailscale connection.");

  if (token !== undefined && !/^[!-~]{1,4096}$/.test(token)) throw new Error("Invalid E2B enrollment token.");
}

export async function guest(
  box: Session,
  template: PoolTemplate,
  send: Send,
  signal?: AbortSignal,
  network?: PoolNetwork,
  token?: string,
) {
  const run = commands(box, send, signal);

  if (network) {
    const { gatewayUrl, fingerprint, key } = network;

    try {
      await run([worker, "pool-network"], JSON.stringify({ gatewayUrl, fingerprint, key }), 70_000);
    } catch {
      throw new PoolNetworkError(
        "The E2B worker couldn’t connect over Tailscale. Check the template and gateway port.",
      );
    }
  }

  if (token === undefined) return;

  const args = network
    ? [...enrollmentArgs({ gatewayUrl: "https://127.0.0.1:9443", fingerprint: network.fingerprint }), "--fixed-route"]
    : enrollmentArgs(template);

  await run(args, token, 50_000);
  await run([worker, "run", "--config", workerConfig]);
}
