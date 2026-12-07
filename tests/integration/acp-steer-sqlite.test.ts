import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { Provider, ProviderProfileKind, ui } from "@canopy/contracts";
import {
  ACP_STEER_CAPABILITY,
  ACP_THREADS_CAPABILITY,
  ANTIGRAVITY_ACP_CAPABILITY,
} from "@canopy/domain/release/protocol";
import { GatewayStore } from "@canopy/gateway/store";
import { tempDir } from "@canopy/testing";
import { openScriptedSqliteTestGateway } from "./support/gateway-sqlite.ts";
import { eventually, type ScriptedTestGateway, type ScriptedWorker } from "./support/gateway.ts";
import { snapshot } from "./support/thread-move.ts";

describe("SQLite gateway steer/queue routing for Antigravity and ACP", () => {
  const dir = tempDir("canopy-acp-steer-sqlite-");
  const repo = join(dir, "repo");
  let gw: ScriptedTestGateway;
  let legacyWorkerId: string;
  let legacyWorker: ScriptedWorker;
  let projectId: string;
  let modernWorkspaceId: string;
  let legacyWorkspaceId: string;

  beforeAll(async () => {
    mkdirSync(repo, { recursive: true });

    gw = await openScriptedSqliteTestGateway(join(dir, "gateway.sqlite"), randomBytes(32), {
      worker: {
        antigravity: true,
        models: [
          {
            provider: Provider.ANTIGRAVITY,
            profileId: "native",
            supportsSteer: true,
            models: [{ id: "gemini-4-neon", displayName: "Gemini 4 Neon", isDefault: true, efforts: ["low", "high"] }],
          },
          {
            provider: Provider.ACP,
            profileId: "acp-v2",
            supportsSteer: true,
            models: [{ id: "v2-model", displayName: "ACP v2", isDefault: true }],
          },
          {
            provider: Provider.ACP,
            profileId: "acp-v1",
            supportsSteer: false,
            models: [{ id: "v1-model", displayName: "ACP v1", isDefault: true }],
          },
        ],
        hello: { capabilities: [ANTIGRAVITY_ACP_CAPABILITY, ACP_THREADS_CAPABILITY, ACP_STEER_CAPABILITY] },
      },
    });

    gw.worker.holdTurns = true;

    const legacy = await gw.addWorker("legacy");
    legacyWorkerId = legacy.workerId;
    legacyWorker = await gw.connect(legacyWorkerId, legacy.credential, "linux", {
      antigravity: true,
      models: [
        {
          provider: Provider.ANTIGRAVITY,
          profileId: "native",
          supportsSteer: false,
          models: [{ id: "gemini-4-neon", displayName: "Gemini 4 Neon", isDefault: true }],
        },
      ],
      hello: { capabilities: [ANTIGRAVITY_ACP_CAPABILITY] },
    });
    legacyWorker.holdTurns = true;

    for (const workerId of [gw.workerId, legacyWorkerId]) {
      await gw.runtime.runPromise(
        GatewayStore.use((s) => s.setWorkerConfig(workerId, { antigravity: { enabled: true } }, gw.userId)),
      );
    }

    const { instances } = await gw.api.listProviderInstances({});
    const agy = instances.find((i) => i.harness === Provider.ANTIGRAVITY && i.id === "native");

    await gw.api.saveProviderInstance({
      harness: Provider.ANTIGRAVITY,
      id: "native",
      create: !agy,
      expectedRevision: agy?.revision ?? 0n,
      kind: ProviderProfileKind.NATIVE,
      label: "Antigravity",
      env: [{ name: "GEMINI_API_KEY", value: "test-key", secret: true }],
    });

    for (const workerId of [gw.workerId, legacyWorkerId])
      await gw.api.setInstanceWorker({ harness: Provider.ANTIGRAVITY, id: "native", workerId, enabled: true });

    for (const id of ["acp-v2", "acp-v1"]) {
      await gw.api.saveProviderInstance({
        harness: Provider.ACP,
        id,
        create: true,
        kind: ProviderProfileKind.NATIVE,
        label: id,
        runtime: { binaryPath: process.execPath, launchArgs: ["--version"] },
      });
      await gw.api.setInstanceWorker({ harness: Provider.ACP, id, workerId: gw.workerId, enabled: true });
    }

    await eventually(
      async () => {
        const { workers } = await gw.api.getOverview({});
        const modern = workers.find((w) => w.id === gw.workerId);
        const old = workers.find((w) => w.id === legacyWorkerId);

        return Boolean(
          modern?.acpSteer &&
          modern.providerInstances.some((i) => i.harness === Provider.ANTIGRAVITY && i.available) &&
          modern.providerInstances.some((i) => i.harness === Provider.ACP && i.id === "acp-v2" && i.available) &&
          modern.providerInstances.some((i) => i.harness === Provider.ACP && i.id === "acp-v1" && i.available) &&
          old &&
          !old.acpSteer &&
          old.providerInstances.some((i) => i.harness === Provider.ANTIGRAVITY && i.available),
        );
      },
      Boolean,
      10_000,
    );

    projectId = (await gw.api.createProject({ name: "ACP steer routing" })).project!.id;
    modernWorkspaceId = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: repo })).workspace!
      .id;
    legacyWorkspaceId = (await gw.api.createWorkspace({ projectId, workerId: legacyWorkerId, rootPath: repo }))
      .workspace!.id;
  }, 30_000);

  afterAll(async () => {
    if (gw) gw.worker.holdTurns = false;

    if (legacyWorker) legacyWorker.holdTurns = false;
    await gw?.close();
  });

  async function startRunningThread(
    workspaceId: string,
    provider: Provider,
    providerProfileId: string,
    model: string,
  ): Promise<{ threadId: string; turnId: string }> {
    const thread = (
      await gw.api.createThread({
        projectId,
        workspaceId,
        provider,
        providerProfileId,
        model,
      })
    ).thread!;

    await eventually(
      () => gw.api.getThread({ threadId: thread.id }),
      (r) => r.thread?.status === "idle",
      5000,
    );

    const started = await gw.api.sendMessage({
      threadId: thread.id,
      text: "Start work",
      clientRequestId: crypto.randomUUID(),
      delivery: ui.MessageDelivery.QUEUE,
    });

    await eventually(
      () => gw.api.getThread({ threadId: thread.id }),
      (r) => r.thread?.status === "running",
      5000,
    );

    return { threadId: thread.id, turnId: started.turn!.id };
  }

  test("dispatches steerTurn for Antigravity and steering-capable ACP profiles on acp_steer_v1 workers", async () => {
    const { workers } = await gw.api.listModels({ workerId: gw.workerId });
    const profiles = workers.flatMap((w) => w.profiles);

    expect(profiles.find((p) => p.provider === Provider.ANTIGRAVITY)?.supportsSteer).toBe(true);
    expect(profiles.find((p) => p.provider === Provider.ACP && p.profileId === "acp-v2")?.supportsSteer).toBe(true);
    expect(profiles.find((p) => p.provider === Provider.ACP && p.profileId === "acp-v1")?.supportsSteer).toBe(false);

    for (const [provider, profileId, model] of [
      [Provider.ANTIGRAVITY, "native", "gemini-4-neon"],
      [Provider.ACP, "acp-v2", "v2-model"],
    ] as const) {
      const { threadId, turnId } = await startRunningThread(modernWorkspaceId, provider, profileId, model);

      try {
        const sent = await gw.api.sendMessage({
          threadId,
          text: `Steer ${profileId}`,
          clientRequestId: crypto.randomUUID(),
          delivery: ui.MessageDelivery.STEER,
        });

        expect(sent.steer).toBeDefined();
        expect(sent.turn).toBeUndefined();

        const delivered = await eventually(
          () => snapshot(gw, threadId),
          (state) => state.steers.some((s) => s.id === sent.steer!.id && s.status === "delivered"),
          5000,
        );

        expect(delivered.steers.find((s) => s.id === sent.steer!.id)?.status).toBe("delivered");
        expect(
          gw.worker.commands.some(
            (cmd) =>
              cmd.case === "steerTurn" && cmd.value.threadId === threadId && cmd.value.inputId === sent.steer!.id,
          ),
        ).toBe(true);
      } finally {
        gw.worker.finish(threadId, turnId);
        await eventually(
          () => gw.api.getThread({ threadId }),
          (r) => r.thread?.status === "idle",
          5000,
        );
      }
    }
  });

  test("queues STEER directly for non-steering ACP v1 profiles and Antigravity on legacy workers without acp_steer_v1", async () => {
    // 1. Configured ACP v1 profile with supportsSteer: false on modern worker.
    const acp = await startRunningThread(modernWorkspaceId, Provider.ACP, "acp-v1", "v1-model");

    try {
      const sent = await gw.api.sendMessage({
        threadId: acp.threadId,
        text: "Should queue immediately",
        clientRequestId: crypto.randomUUID(),
        delivery: ui.MessageDelivery.STEER,
      });

      expect(sent.steer).toBeUndefined();
      expect(sent.turn?.status).toBe("queued");

      const fromQueue = await gw.api.steerQueuedTurn({ turnId: sent.turn!.id });

      const reverted = await eventually(
        () => snapshot(gw, acp.threadId),
        (state) => state.steers.some((s) => s.id === fromQueue.steer?.id && s.status === "queued"),
        5000,
      );

      expect(reverted.steers.find((s) => s.id === fromQueue.steer?.id)?.reason).toContain("next turn");
      expect(gw.worker.commands.some((cmd) => cmd.case === "steerTurn" && cmd.value.threadId === acp.threadId)).toBe(
        false,
      );
    } finally {
      gw.worker.holdTurns = false;
      gw.worker.finish(acp.threadId, acp.turnId);
      await eventually(
        () => gw.api.getThread({ threadId: acp.threadId }),
        (r) => r.thread?.status === "idle",
        5000,
      );
      gw.worker.holdTurns = true;
    }

    // 2. Antigravity on a worker without acp_steer_v1.
    const old = await startRunningThread(legacyWorkspaceId, Provider.ANTIGRAVITY, "native", "gemini-4-neon");

    try {
      const sent = await gw.api.sendMessage({
        threadId: old.threadId,
        text: "Legacy worker queues",
        clientRequestId: crypto.randomUUID(),
        delivery: ui.MessageDelivery.STEER,
      });

      expect(sent.steer).toBeUndefined();
      expect(sent.turn?.status).toBe("queued");
      expect(legacyWorker.commands.some((cmd) => cmd.case === "steerTurn" && cmd.value.threadId === old.threadId)).toBe(
        false,
      );
    } finally {
      legacyWorker.holdTurns = false;
      legacyWorker.finish(old.threadId, old.turnId);
      await eventually(
        () => gw.api.getThread({ threadId: old.threadId }),
        (r) => r.thread?.status === "idle",
        5000,
      );
      legacyWorker.holdTurns = true;
    }
  });
});
