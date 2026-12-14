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

const network = {
  tailscale: true,
  tailscaleKey: "tskey-auth-" + crypto.randomUUID(),
  gatewayUrl: "https://100.64.1.2:7443",
  fingerprint: "f".repeat(64),
};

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
      { ...network, action: "inspect" },
      { ...network, tailscale: false },
      { ...network, tailscaleKey: "" },
      { ...network, tailscaleKey: "tskey-client-invalid" },
      { ...network, expectedEngine: "" },
      { ...network, gatewayUrl: "https://100.128.1.2:7443" },
      { ...network, fingerprint: "" },
      { ...network, action: "enroll", token, tailscaleKey: "" },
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

    stdinOnly = input === token + "\n" && !args.join(" ").includes(token) && !args.includes("--fixed-route");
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

test("Docker pins both Tailscale and enrollment to the original container even if the name is reused", async () => {
  const id = "a".repeat(64);
  let current = id;
  const steps: string[] = [];
  const { gatewayUrl, fingerprint, tailscaleKey: key } = network;

  const f = await fixture(async (args, input, timeout) => {
    if (args.join(" ").includes(key) || args.join(" ").includes(token)) throw new Error();

    if (args[0] === "info") return engine;

    if (args[0] === "ps") return `${current} ${resource} exited ${job}`;

    if (args[0] === "start" && args[1] === id) {
      current = "b".repeat(64);
      steps.push("start");
    } else if (args[0] === "exec" && args.includes(id) && args.includes("-i")) {
      if (args.at(-1) === "pool-network") {
        if (
          args.at(-2) !== "/usr/local/bin/canopy-worker" ||
          args[args.indexOf("--user") + 1] !== "10001:10001" ||
          args.includes("--fixed-route") ||
          timeout !== 60_000 ||
          input !== JSON.stringify({ key, gatewayUrl, fingerprint }) + "\n"
        )
          throw new Error();
        steps.push("network");
      } else if (
        input === token + "\n" &&
        args.includes("--fixed-route") &&
        args[args.indexOf("--gateway") + 1] === "https://127.0.0.1:9443" &&
        args[args.indexOf("--fingerprint") + 1] === fingerprint
      )
        steps.push("enroll");
    }

    return "";
  });

  try {
    const invite = command({ ...network, action: "enroll", resource, token });
    expect(await f.host.handleCommand(invite)).toMatchObject({ ok: true, dockerPool: { value: "" } });
    expect(steps).toEqual(["start", "network", "enroll"]);
    expect(await f.runtime.runPromise(Journal.use((j) => j.commandResult(invite.commandId)))).toBeUndefined();
  } finally {
    await f.close();
  }
});

test("Docker verifies the relay on warm resume and withholds enrollment when the relay fails", async () => {
  const id = "a".repeat(64);
  const calls: string[] = [];
  let owner = Bun.randomUUIDv7();

  const f = await fixture(async (args, input) => {
    if (args[0] === "info") return engine;

    if (args[0] === "ps") return `${id} ${resource} running ${owner}`;

    if (args.at(-1) === "pool-network" && input?.includes(network.tailscaleKey)) {
      calls.push("network");
      throw new Error(input);
    }

    calls.push("unexpected");

    return "";
  });

  try {
    const start = command({ ...network, action: "start", resource });
    expect(await f.host.handleCommand(start)).toMatchObject({ ok: false, errorCode: "DOCKER_POOL_FAILED" });
    expect(calls).toEqual([]);
    owner = job;
    const resume = await f.host.handleCommand(command({ ...network, action: "start", resource }));
    expect(resume).toMatchObject({ ok: false, errorCode: "DOCKER_POOL_NETWORK_FAILED" });
    expect(resume?.errorMessage).not.toContain(network.tailscaleKey);
    expect(calls).toEqual(["network"]);
    const invite = command({ ...network, action: "enroll", resource, token });
    expect(await f.host.handleCommand(invite)).toMatchObject({ ok: false, errorCode: "DOCKER_POOL_NETWORK_FAILED" });
    expect(calls).toEqual(["network", "network"]);
  } finally {
    await f.close();
  }
});
