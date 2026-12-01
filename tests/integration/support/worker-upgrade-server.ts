import { join } from "node:path";
import { createClient } from "@connectrpc/connect";
import { ui } from "@canopy/contracts";
import { createGrpcClientTransport } from "@canopy/transport";
import { healthcheck } from "../../../apps/gateway/src/healthcheck.ts";
import { gatewayCommandFor } from "./gateway-relocation-entry.ts";
import { loopbackPort } from "./gateway-relocation-ssh.ts";
import { SERVICE_TOKEN } from "./gateway-rpc.ts";
import { eventually } from "./gateway.ts";

/** Start the server entrypoint with its SQLite build capability. It selects the database
 * using the installation state directory and its existing PostgreSQL configuration. */
export function upgradeInstallation(directory: string, url: string, key: Buffer) {
  const state = join(directory, "server");
  const port = loopbackPort();

  const env = {
    PATH: process.env["PATH"],
    HOME: directory,
    TMPDIR: directory,
    XDG_CONFIG_HOME: join(directory, "config"),
    XDG_CACHE_HOME: join(directory, "cache"),
    XDG_STATE_HOME: join(directory, "log"),
    STATE_DIRECTORY: state,
    CANOPY_DATABASE_URL: url,
    CANOPY_SECRETS_KEY: key.toString("base64"),
    CANOPY_UI_SERVICE_TOKEN: SERVICE_TOKEN,
    CANOPY_DEV_USER_EMAIL: "dev@localhost",
    CANOPY_HOST: "127.0.0.1",
    CANOPY_PORT: String(port),
    CANOPY_NETWORK_PORT: String(loopbackPort()),
    CANOPY_LINK_DISCOVERY: "off",
    CANOPY_INSTALL_KIND: "source",
    CANOPY_WEB: "off",
  };

  const grpcUrl = `http://127.0.0.1:${port}`;

  const api = createClient(
    ui.GatewayService,
    createGrpcClientTransport({
      baseUrl: grpcUrl,
      interceptors: [
        (next) => (req) => {
          req.header.set("authorization", `Bearer ${SERVICE_TOKEN}`);

          return next(req);
        },
      ],
    }),
  );

  return {
    api,
    grpcUrl,
    file: join(state, "database", "gateway.sqlite"),
    async refusesStartup(sqlite: boolean, expectedError: string) {
      const child = Bun.spawn(gatewayCommandFor(sqlite), {
        env: { ...env, CANOPY_PORT: String(loopbackPort()), CANOPY_NETWORK_PORT: String(loopbackPort()) },
        stdin: "ignore",
        stdout: "ignore",
        stderr: "pipe",
        timeout: 10000,
        killSignal: "SIGKILL",
      });

      const [code, message] = await Promise.all([child.exited, new Response(child.stderr).text()]);

      return code === 1 && message.includes(expectedError);
    },
    async start() {
      const child = Bun.spawn(gatewayCommandFor(true), { env, stdio: ["ignore", "ignore", "ignore"] });

      async function stop() {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
        const guard = setTimeout(() => child.kill("SIGKILL"), 8000);

        try {
          await child.exited;
        } finally {
          clearTimeout(guard);
        }
      }

      try {
        const ready = await eventually(
          async () => {
            if (child.exitCode !== null || child.signalCode !== null)
              throw new Error(
                `Gateway exited during automatic SQLite startup (${child.exitCode ?? child.signalCode}).`,
              );

            return (await healthcheck(env)) === 0;
          },
          Boolean,
          45000,
        );

        if (!ready) throw new Error("Gateway did not finish automatic database startup");

        return stop;
      } catch (error) {
        await stop();
        throw error;
      }
    },
  };
}
