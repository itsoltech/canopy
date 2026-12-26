import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { WelcomeSchema } from "@canopy/contracts";
import { ManagedRuntime } from "effect";
import type { GatewayLink } from "../gateway-link/index.ts";
import { Journal } from "../journal/index.ts";
import { WorkerHost, type WorkerHostOptions } from "./host.ts";

export async function attachedWorker(
  dataDir: string,
  options: Pick<WorkerHostOptions, "fullAccess" | "dockerRun"> = {},
) {
  const runtime = ManagedRuntime.make(Journal.layer(join(dataDir, "journal.db")));

  const host = new WorkerHost({
    dataDir,
    runtime,
    clientVersion: "test",
    ...options,
    cliEnv: { HOME: dataDir, PATH: join(dataDir, "bin") },
    cliProbe: {
      platform: process.platform,
      home: dataDir,
      docker: false,
      locate: () => [],
      which: () => null,
      realpath: () => undefined,
      version: async () => ({ error: "Unavailable" }),
    },
  });

  const cli = Promise.withResolvers<void>();
  const tools = Promise.withResolvers<void>();
  const end = Promise.withResolvers<Awaited<GatewayLink["closed"]>>();

  const link: GatewayLink = {
    welcome: create(WelcomeSchema),
    messages: { async *[Symbol.asyncIterator]() {} },
    closed: end.promise,
    close: () => end.resolve({}),
    send(payload) {
      if (payload.case === "cliTools") cli.resolve();

      if (payload.case === "agentToolsReport") tools.resolve();
    },
  };

  host.attach(link);
  await Promise.all([cli.promise, tools.promise]);

  return {
    host,
    link,
    runtime,
    async close() {
      host.detach(link);
      link.close();
      await host.close();
      await runtime.dispose();
    },
  };
}
