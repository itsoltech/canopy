import { startGrpcServer } from "@canopy/transport";
import type { Interceptor } from "@connectrpc/connect";
import { connect } from "node:net";
import type { Client } from "ssh2";
import type { GatewayCore } from "../../../core/core.ts";
import type { Allocation } from "./identity.ts";
import { exchange } from "./ssh.ts";

const host = "127.0.0.1";
const port = 9443;

// The VM's loopback socket can reach only this worker API, never a caller-selected
// host or the private Desktop API. Its TLS identity survives gateway restarts.
export class CloudTunnels {
  admission?: Interceptor;
  private readonly sessions = new Map<string, { client: Client; close: () => Promise<void> }>();

  constructor(private readonly core: GatewayCore) {}

  has(id: string) {
    return this.sessions.has(id);
  }

  async attach(value: Allocation, client: Client, signal: AbortSignal) {
    await this.close(value.id);
    signal.throwIfAborted();

    if (!value.host || !this.admission) throw new Error("Missing gateway or cloud host identity.");
    const { core } = this;

    const server = await startGrpcServer({
      host,
      port: 0,
      tls: { cert: value.certificate, key: value.tlsKey },
      interceptors: [this.admission, core.diagnostics.interceptor],
      routes(router) {
        core.link.routes(router);
        core.workers.routes(router);
        core.updates.service.routes(router);
      },
    });

    let closing: Promise<void> | undefined;

    const close = () => {
      if (this.sessions.get(value.id)?.client === client) this.sessions.delete(value.id);
      closing ??= server.close(0);
      client.destroy();

      return closing;
    };

    this.sessions.set(value.id, { client, close });
    client.once("close", () => {
      void close();
    });
    client.on("tcp connection", (info, accept, reject) => {
      if (closing || info.destIP !== host || info.destPort !== port || info.srcIP !== host) return reject();
      const channel = accept();
      const local = connect({ host, port: server.port });
      channel.on("error", () => local.destroy());
      channel.once("close", () => local.destroy());
      local.on("error", () => channel.destroy());
      local.once("close", () => channel.destroy());
      channel.pipe(local);
      local.pipe(channel);
    });

    try {
      await exchange<void>(client, signal, (done, fail) => {
        client.forwardIn(host, port, (error, bound) => (error || (bound && bound !== port) ? fail() : done()));
      });
    } catch (error) {
      await close();
      throw error;
    }
  }

  async close(id: string) {
    await this.sessions.get(id)?.close();
  }

  async shutdown() {
    await Promise.all(Array.from(this.sessions.values(), (session) => session.close()));
  }
}
