import { validDockerNetwork } from "@canopy/process-governor/docker-pool";
import { Schema } from "effect";
import type { PoolNetwork, PoolTemplate } from "../../driver.ts";
import { PoolNetworkError } from "../../network-error.ts";
import { enrollmentArgs, worker, workerConfig } from "../enrollment.ts";
import type { DaytonaApi } from "./daytona-api.ts";

const processRecord = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]{1,128}$/)),
  kind: Schema.Literal("exec"),
  keepLogs: Schema.Literal("none"),
  state: Schema.Literals(["starting", "provisioning", "running"]),
  stdin: Schema.Literals(["open", "closed"]),
  user: Schema.Literal("canopy"),
  argv: Schema.Array(Schema.String),
});

const exited = Schema.Struct({ reason: Schema.Literal("exited"), exitCode: Schema.Literal(0) });

export function checkConnection(template: PoolTemplate, network?: PoolNetwork, token?: string) {
  if (
    Boolean(template.tailscale) !== Boolean(network) ||
    (network && (!validDockerNetwork(network) || network.fingerprint !== template.fingerprint))
  )
    throw new PoolNetworkError("Canopy couldn’t verify the Daytona worker’s connection. Check the Tailscale settings.");

  if (token !== undefined && !/^[!-~]{1,4096}$/.test(token)) throw new Error("Invalid Daytona invitation.");
}

export async function runGuest(
  api: DaytonaApi,
  template: PoolTemplate,
  id: string,
  network?: PoolNetwork,
  token?: string,
) {
  if (!token && !network) return;

  const request = await api.toolbox(id);

  async function launch(argv: string[], input?: { line: string; timeoutMs: number }) {
    const stdin = input ? "open" : "closed";

    const command = await request("/processes", processRecord, {
      method: "POST",
      body: {
        kind: "exec",
        argv,
        cwd: "/workspace",
        user: "canopy",
        env: { HOME: "/home/canopy" },
        keepLogs: "none",
        stdin,
        timeoutMs: input?.timeoutMs,
      },
    });

    if (
      command.stdin !== stdin ||
      command.argv.length !== argv.length ||
      command.argv.some((arg, i) => arg !== argv[i])
    )
      throw new Error("Unexpected Daytona process.");

    if (!input) return;

    const path = `/processes/${command.id}`;

    await request(path + "/stdin", Schema.Null, {
      method: "POST",
      body: { data: input.line + "\n", eof: true },
    });
    await request(`${path}/wait?timeoutMs=${input.timeoutMs + 5000}`, exited, {
      timeoutMs: input.timeoutMs + 10_000,
    });
  }

  if (network) {
    const { gatewayUrl, fingerprint, key } = network;
    await launch([worker, "pool-network"], {
      line: JSON.stringify({ gatewayUrl, fingerprint, key }),
      timeoutMs: 65_000,
    });
  }

  // Resuming restores the original worker process along with the sandbox memory.
  if (!token) return;
  const route = network ? { gatewayUrl: "https://127.0.0.1:9443", fingerprint: network.fingerprint } : template;
  const args = enrollmentArgs(route);

  if (network) args.push("--fixed-route");
  await launch(args, { line: token, timeoutMs: 45_000 });
  await launch([worker, "run", "--config", workerConfig]);
}
