import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { CommandSchema, DockerPoolOperationSchema, WelcomeSchema } from "@canopy/contracts";
import type { DockerRun } from "@canopy/process-governor/docker-pool";
import { tempDir } from "@canopy/testing";
import { ManagedRuntime } from "effect";
import type { GatewayLink } from "../gateway-link/index.ts";
import { Journal } from "../journal/index.ts";
import { WorkerHost } from "./host.ts";

const job = Bun.randomUUIDv7();
const resource = `canopy-pool-${job}`;
const engine = crypto.randomUUID();
const token = "canopy_enroll_" + "x".repeat(43);

const spec = {
  gatewayUrl: "https://gateway.example.test",
  image: "canopy-worker:test",
  cpus: 2,
  memoryMb: 4096,
  ttlMinutes: 60,
  expectedEngine: createHash("sha256").update(engine).digest("hex"),
};

function command(
  operation: MessageInitShape<typeof DockerPoolOperationSchema>,
  commandId: string = crypto.randomUUID(),
) {
  return create(CommandSchema, {
    commandId,
    kind: { case: "dockerPool", value: { ...spec, ...operation } },
  });
}

async function fixture(dockerRun: DockerRun) {
  const dataDir = tempDir("canopy-docker-pool-");
  const runtime = ManagedRuntime.make(Journal.layer(join(dataDir, "journal.db")));

  const host = new WorkerHost({
    dataDir,
    runtime,
    clientVersion: "test",
    dockerRun,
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

test("a Docker pool host rejects malformed requests and a stale link before invoking Docker", async () => {
  let calls = 0;

  const f = await fixture(async () => {
    calls++;

    return engine;
  });

  try {
    for (const invalid of [
      { action: "exec" },
      { image: "--help" },
      { gatewayUrl: "https://user@gateway.example.test" },
      { fingerprint: "abcd" },
      { cpus: 0 },
      { memoryMb: 128 },
      { ttlMinutes: 1441 },
      { expectedEngine: "invalid" },
      { token },
      { resource: "unrelated" },
      { resource: "canopy-pool-00000000-0000-0000-0000-000000000000" },
      { action: "create", resource },
      { action: "probe" },
      { action: "enroll", token: token + "\n" },
    ])
      expect(await f.host.handleCommand(command({ action: "start", resource, ...invalid }))).toMatchObject({
        ok: false,
        errorCode: "DOCKER_POOL_INVALID",
      });

    expect(await f.host.handleCommand(command({ action: "destroy", resource }), { ...f.link })).toMatchObject({
      ok: false,
      errorCode: "DOCKER_POOL_DISCONNECTED",
    });
    expect(calls).toBe(0);
  } finally {
    await f.close();
  }
});

test("Docker enrollment stays off the journal, hides process output and does not block inspection", async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let stdinOnly = false;

  const f = await fixture(async (args, input) => {
    if (args[0] === "info") return engine;

    if (args[0] === "ps") return `${"a".repeat(64)} ${resource} running ${job}`;

    if (args[0] !== "exec") throw new Error("Unexpected operation");

    stdinOnly = input === token + "\n" && !args.join(" ").includes(token);
    entered.resolve();
    await release.promise;
    throw new Error("private process output");
  });

  const invite = command({ action: "enroll", resource, token });
  const pending = f.host.handleCommand(invite);

  try {
    await Promise.race([entered.promise, pending]);
    expect(stdinOnly).toBe(true);
    const inspect = command({ action: "inspect", resource: job }, invite.commandId);
    expect(await f.host.handleCommand(inspect)).toMatchObject({ ok: true, dockerPool: { value: "running" } });
    release.resolve();
    const failure = await pending;
    expect(failure).toMatchObject({ ok: false, errorCode: "DOCKER_POOL_FAILED" });
    expect(failure?.errorMessage).not.toContain("private process output");
    expect(await f.runtime.runPromise(Journal.use((j) => j.commandResult(invite.commandId)))).toBeUndefined();

    const changed = command({ action: "inspect", resource, expectedEngine: "0".repeat(64) });
    expect(await f.host.handleCommand(changed)).toMatchObject({ ok: false, errorCode: "DOCKER_POOL_PROBE_FAILED" });

    const start = command({ action: "start", resource });
    await f.runtime.runPromise(Journal.use((j) => j.rememberCommand({ commandId: start.commandId, ok: false })));
    expect(await f.host.handleCommand(start)).toMatchObject({ ok: true, dockerPool: { value: "" } });
    expect(await f.runtime.runPromise(Journal.use((j) => j.commandResult(start.commandId)))).toMatchObject({
      ok: false,
    });
  } finally {
    release.resolve();
    await pending;
    await f.close();
  }
});
