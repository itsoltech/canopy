import { expect } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import {
  AgentTool,
  AgentToolCallSchema,
  type AgentToolCall,
  type AgentToolResult,
  type Command,
  type RemoteDeviceCommand,
} from "@canopy/contracts";
import { AGENT_PREVIEW_STREAM_CAPABILITY, REMOTE_DEVICE_CAPABILITY } from "@canopy/domain/release/protocol";
import { parseObject } from "@canopy/domain/json";
import type { JsonObject } from "@canopy/domain";
import { GatewayStore } from "@canopy/gateway/store";
import { journalHello, openGatewayLink, type GatewayLink } from "@canopy/worker/gateway-link";
import { Journal } from "@canopy/worker/journal";
import { WorkerHost, serveLink } from "@canopy/worker/runtime";
import { ManagedRuntime } from "effect";
import { codexFixtureHomes } from "./codex-device.ts";
import { eventually, type TestGateway } from "./gateway.ts";

/** Observe the wire operations and lose one successful reply at the link boundary. All commands run in WorkerHost. */
class DeviceHost extends WorkerHost {
  readonly acquisitions: string[] = [];
  sourceExports = 0;
  readBatches = 0;
  receivedBytes = 0;
  lastClick?: RemoteDeviceCommand;
  lastRelease?: RemoteDeviceCommand;
  readonly rawReplies = new Map<string, AgentToolResult | undefined>();
  loseNextClickReply = false;

  override async handleCommand(command: Command, link?: GatewayLink) {
    const kind = command.kind;

    if (kind.case === "deviceArtifact" && kind.value.action.case === "exportSource") this.sourceExports++;

    if (kind.case === "deviceArtifact" && kind.value.action.case === "readBatch") this.readBatches++;

    if (kind.case === "deviceArtifact" && kind.value.action.case === "writeBatch")
      this.receivedBytes += kind.value.action.value.chunks.reduce((size, chunk) => size + chunk.data.byteLength, 0);

    if (kind.case === "remoteDevice" && kind.value.action === "acquire") this.acquisitions.push(kind.value.deviceId);

    const result = await super.handleCommand(command, link);

    if (result?.ok && kind.case === "remoteDevice") {
      if (kind.value.action === "release") this.lastRelease = kind.value;

      if (kind.value.action === "call" && kind.value.name === "click") {
        this.lastClick = kind.value;

        if (this.loseNextClickReply) {
          this.loseNextClickReply = false;
          link?.close();

          return undefined;
        }
      }
    }

    return result;
  }

  override handleAgentToolResult(result: AgentToolResult, link?: GatewayLink) {
    if (this.rawReplies.has(result.callId)) this.rawReplies.set(result.callId, result);
    super.handleAgentToolResult(result, link);
  }
}

export const simulator = {
  id: "11111111-2222-3333-4444-555555555555",
  name: "iPhone Simulator",
  platform: "ios",
  kind: "simulator",
  booted: true,
} as const;

export const phone = {
  id: "00008110-00123456789ABC01",
  name: "Test iPhone",
  platform: "ios",
  kind: "device",
  booted: true,
} as const;

export const privatePhone = { ...phone, id: "00008110-00123456789ABC02", name: "Private iPhone" };
export const wirelessPhone = { ...phone, id: "192.0.2.11:5555", name: "Original Pixel", platform: "android" };

export const android = {
  id: "emulator-5554",
  name: "Pixel",
  platform: "android",
  kind: "emulator",
  booted: true,
} as const;

export const frame = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

export function routeRequest(scope: { threadId: string; turnId: string }, name: string, args: JsonObject) {
  const callId = crypto.randomUUID();

  return create(AgentToolCallSchema, {
    threadId: scope.threadId,
    turnId: scope.turnId,
    callId,
    itemId: callId,
    toolName: "route_agent_device",
    argumentsJson: JSON.stringify({ name, arguments: args }),
    expiresAt: timestampFromDate(new Date(Date.now() + 30_000)),
  });
}

export async function deviceInfo(gw: TestGateway, workerId: string) {
  const worker = (await gw.api.getOverview({})).workers.find((w) => w.id === workerId);

  if (!worker?.online || !worker.appliedVersion) return undefined;

  return worker.agentTools.find((item) => item.tool?.tool === AgentTool.DEVICE)?.tool;
}

export async function deviceWorker(
  gw: TestGateway,
  dir: string,
  name: string,
  target?: readonly (JsonObject & { id: string })[] | { cliEnv: NodeJS.ProcessEnv },
  codex = !target,
) {
  const bin = join(dir, "bin");
  mkdirSync(bin, { recursive: true });
  const registered = target ? await gw.addWorker(name) : { workerId: gw.workerId, credential: gw.workerCredential };
  const devices = target && !("cliEnv" in target) ? target : undefined;
  const native = target && "cliEnv" in target ? target : undefined;

  if (devices) {
    const fixture = new URL("./remote-device-native.ts", import.meta.url);
    writeFileSync(
      join(bin, "agent-device"),
      `#!${process.execPath}\nawait import(${JSON.stringify(fixture.href)});\n`,
      { mode: 0o700 },
    );
    writeFileSync(join(bin, "devices.json"), JSON.stringify(devices));
    writeFileSync(join(bin, "frame.png"), frame);
  } else if (!target) {
    gw.worker.link.close();
    await gw.worker.link.closed;
  }

  const { workerId, credential } = registered;
  const executable = join(import.meta.dir, "remote-device-codex.ts");
  await gw.runtime.runPromise(
    GatewayStore.use((store) =>
      store.setWorkerConfig(
        workerId,
        {
          codex: codex ? { enabled: true, executablePath: executable } : { enabled: false },
          claude: { enabled: false },
        },
        gw.userId,
      ),
    ),
  );
  const runtime = ManagedRuntime.make(Journal.layer(join(dir, "journal.db")));

  const host = new DeviceHost({
    runtime,
    dataDir: dir,
    clientVersion: "test",
    deviceHomes: codexFixtureHomes(dir),
    cliEnv: native?.cliEnv ?? { HOME: dir, PATH: bin },
    probe: {
      which: (name) => (name === "codex" ? executable : null),
      version: () => "codex-cli 0.170.0",
      login: () => "Fixture",
      realDirectory: (path) => path,
    },
  });

  const previewAcks: { previewId: string; frameId: bigint }[] = [];

  const connect = async () => {
    const connected = await openGatewayLink({
      baseUrl: gw.grpcUrl,
      credential,
      hello: {
        workerId,
        host: { os: process.platform },
        homeDirectory: dir,
        attachmentsRoot: host.attachmentsRoot,
        capabilities: [
          "running_turns",
          "full_access",
          "agent_tools_v1",
          "agent_preview_v1",
          AGENT_PREVIEW_STREAM_CAPABILITY,
          REMOTE_DEVICE_CAPABILITY,
        ],
        runningTurns: host.runningTurns(),
        ...(await runtime.runPromise(journalHello())),
      },
    });

    const preview = connected.previewStream;

    if (!preview) throw new Error("Missing isolated Device Preview stream");
    connected.previewStream = async function* (id, events, signal) {
      for await (const command of preview(id, events, signal)) {
        if (command.kind.case === "ack") previewAcks.push(command.kind.value);
        yield command;
      }
    };

    return connected;
  };

  let link = await connect();
  let serving = serveLink(link, host, runtime);

  const close = async () => {
    link.close();
    await serving;
    await host.close();
    await runtime.dispose();
  };

  try {
    const view = await eventually(
      () => deviceInfo(gw, workerId),
      (info) =>
        native
          ? info?.installable === true
          : devices
            ? info?.deviceInventory?.devices.length === devices.length
            : info?.installed === false,
      12_000,
    );

    if (native) expect(view?.installable).toBe(true);
    else expect(view?.installed).toBe(Boolean(devices));

    if (devices)
      expect(view?.deviceInventory?.devices.map((d) => d.id).sort()).toEqual(devices.map((d) => d.id).sort());
  } catch (cause) {
    await close();
    throw cause;
  }

  return {
    workerId,
    host,
    previewAcks,
    dir,
    close,
    async reconnect() {
      link.close();
      await serving;
      link = await connect();
      serving = serveLink(link, host, runtime);
    },
    calls() {
      const file = join(bin, "calls.jsonl");

      return existsSync(file) ? readFileSync(file, "utf8").split("\n").slice(0, -1).map(parseObject) : [];
    },
    async sendCall(call: AgentToolCall) {
      const { callId } = call;
      host.rawReplies.set(callId, undefined);

      try {
        link.send({ case: "agentToolCall", value: call });
        const reply = await eventually(async () => host.rawReplies.get(callId), Boolean);

        if (!reply) throw new Error("WorkerLink did not receive the routed Device result");

        return reply;
      } finally {
        host.rawReplies.delete(callId);
      }
    },
  };
}

export type DeviceWorker = Awaited<ReturnType<typeof deviceWorker>>;
