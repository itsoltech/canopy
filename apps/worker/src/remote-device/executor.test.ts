import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { CommandSchema, RemoteDeviceCommandSchema, WelcomeSchema } from "@canopy/contracts";
import { tempDir, waitForProcessStopped } from "@canopy/testing";
import { ManagedRuntime } from "effect";
import { AgentTools } from "../agent-tools/index.ts";
import { executable } from "../agent-tools/fixtures.test-support.ts";
import type { GatewayLink } from "../gateway-link/index.ts";
import { Journal } from "../journal/index.ts";
import { HostContext } from "../runtime/host-context.ts";
import { HostState } from "../runtime/host-state.ts";

const target = { deviceId: "emulator-5554", platform: "android", deviceKind: "emulator" };
const lost = { code: "REMOTE_DEVICE_LEASE_LOST" };

function connection(): GatewayLink {
  const end = Promise.withResolvers<Record<string, never>>();

  return {
    welcome: create(WelcomeSchema),
    messages: { async *[Symbol.asyncIterator]() {} },
    closed: end.promise,
    close: () => end.resolve({}),
    send: () => {},
  };
}

async function fixture() {
  const dataDir = tempDir("canopy-device-executor-");
  const dispatched = join(dataDir, "dispatched.pid");

  const command = executable(
    join(dataDir, "bin", "agent-device"),
    `
import { renameSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
const args = process.argv.slice(2);
const ok = data => console.log(JSON.stringify({success:true,data}));
if (args.includes("--version")) console.log("0.21.37");
else if (args.includes("doctor")) ok({status:"pass",checks:[{id:"device",status:"pass",summary:"Ready"}]});
else if (args.includes("devices")) ok({devices:[{id:"emulator-5554",name:"Test phone",platform:"android",kind:"emulator",booted:true}]});
else if (args.includes("capabilities")) ok({availableCommands:["install"]});
else if (args.includes("list")) ok({sessions:[]});
else if (args.includes("status")) ok({state:"stopped"});
else if (args.includes("mcp")) {
  for await (const line of createInterface({input:process.stdin})) {
    const rpc = JSON.parse(line);
    if (rpc.id === undefined) continue;
    const reply = result => console.log(JSON.stringify({jsonrpc:"2.0",id:rpc.id,result}));
    if (rpc.method === "initialize") reply({protocolVersion:rpc.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:"device",version:"1"}});
    else if (rpc.method === "tools/list") reply({tools:["snapshot","click"].map(name=>({name,inputSchema:{type:"object"}}))});
    else if (rpc.method === "tools/call") {
      const path = ${JSON.stringify(dispatched)};
      writeFileSync(path + ".tmp", String(process.pid));
      renameSync(path + ".tmp", path);
      if (rpc.params.name === "click") process.exit(1);
    }
  }
} else process.exit(1);
`,
  );

  const runtime = ManagedRuntime.make(Journal.layer(join(dataDir, "journal.db")));
  const env = { HOME: dataDir, PATH: process.env["PATH"] };
  const state = new HostState({ dataDir, runtime, cliEnv: env, clientVersion: "test" });
  state.agentTools = new AgentTools({
    dataDir,
    env,
    probe: { which: (name) => (name === "agent-device" ? command : null) },
    send: () => {},
    progress: () => {},
  });
  const ctx = new HostContext(state, { applyConfig: async () => ({}), sendPreviews: () => {} });

  const attach = () => {
    const link = connection();
    state.link = link;
    ctx.remoteDevices.attach(link);

    return link;
  };

  const link = attach();
  await state.agentTools.report();
  const scope = { threadId: crypto.randomUUID(), projectId: crypto.randomUUID(), leaseId: crypto.randomUUID() };

  const execute = (fields: MessageInitShape<typeof RemoteDeviceCommandSchema>, on = link) =>
    ctx.ops.execute(
      create(CommandSchema, {
        commandId: crypto.randomUUID(),
        kind: {
          case: "remoteDevice",
          value: {
            ...scope,
            ...target,
            callId: crypto.randomUUID(),
            ...fields,
          },
        },
      }),
      on,
    );

  return {
    ctx,
    state,
    link,
    scope,
    attach,
    execute,
    dispatched,
    async close() {
      await ctx.remoteDevices.close();
      await state.agentTools.close();
      await runtime.dispose();
    },
  };
}

test("the old device lease cannot control or release the same native target after the pool retires it", async () => {
  const f = await fixture();
  const { threadId, leaseId } = f.scope;

  try {
    const local = f.ctx.remoteDevices.previewLease(f.link, threadId, "", "", "");
    expect(local?.aborted).toBe(false);
    await f.execute({ action: "acquire" });
    expect(local?.aborted).toBe(true);
    const leased = f.ctx.remoteDevices.previewLease(f.link, threadId, leaseId, target.deviceId, target.platform);
    expect(leased?.aborted).toBe(false);
    await expect(f.execute({ action: "release", projectId: crypto.randomUUID() })).rejects.toMatchObject(lost);
    expect(leased?.aborted).toBe(false);

    // The pool also takes this path when its five-minute idle timer expires, independently of the broker.
    await f.state.agentTools.releaseRemoteDevice(threadId);
    expect(leased?.aborted).toBe(true);
    await f.execute({ action: "release" });
    const next = crypto.randomUUID();
    await f.execute({ action: "acquire", leaseId: next });
    await expect(f.execute({ action: "call", name: "snapshot", argumentsJson: "{}" })).rejects.toMatchObject(lost);
    await f.execute({ action: "release" });
    expect((await f.execute({ action: "status", leaseId: next })).remoteDevice?.device?.id).toBe(target.deviceId);
    expect(existsSync(f.dispatched)).toBe(false);
  } finally {
    await f.close();
  }
});

test("cancellation fences an admitted native call and a replacement link cannot revive the lease", async () => {
  const f = await fixture();

  try {
    await f.execute({ action: "acquire" });
    const callId = crypto.randomUUID();
    const pending = f.execute({ action: "call", name: "snapshot", argumentsJson: "{}", callId });

    const outcome = pending.then(
      () => "completed",
      (error: Error) => error,
    );

    const deadline = Date.now() + 5_000;

    while (!existsSync(f.dispatched) && Date.now() < deadline) await Bun.sleep(5);
    const pid = Number(readFileSync(f.dispatched, "utf8"));
    await f.execute({ action: "cancel", callId });
    expect(await outcome).toMatchObject({ code: "REMOTE_DEVICE_OUTCOME_UNKNOWN" });
    await f.execute({ action: "release" });
    await waitForProcessStopped(pid);

    const next = f.attach();
    await expect(f.execute({ action: "acquire" }, next)).rejects.toMatchObject(lost);
    await expect(f.execute({ action: "call", name: "snapshot", argumentsJson: "{}" })).rejects.toMatchObject({
      code: "REMOTE_DEVICE_DISCONNECTED",
    });
  } finally {
    await f.close();
  }
}, 12_000);

test("a native MCP process lost after a gesture reports uncertainty and retires its device session", async () => {
  const f = await fixture();

  try {
    await f.execute({ action: "acquire" });
    await expect(f.execute({ action: "call", name: "click", argumentsJson: '{"x": 1, "y": 1}' })).rejects.toMatchObject(
      {
        code: "REMOTE_DEVICE_OUTCOME_UNKNOWN",
      },
    );
    const pid = Number(readFileSync(f.dispatched, "utf8"));
    await waitForProcessStopped(pid);
    await expect(f.execute({ action: "status" })).rejects.toMatchObject(lost);
  } finally {
    await f.close();
  }
});
