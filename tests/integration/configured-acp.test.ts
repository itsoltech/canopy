import { expect, test } from "bun:test";
import { join, resolve } from "node:path";
import { create } from "@bufbuild/protobuf";
import { AgentToolCallSchema, PermissionMode, Provider, ProviderProfileKind, type ui } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { eventually, failure } from "./support/gateway.ts";
import { startInstanceFixture, type InstanceFixture } from "./support/instance-fixture.ts";
import { snapshot } from "./support/thread-move.ts";

test.skipIf(!dockerAvailable)(
  "a configured ACP command handles approval and reopens its own conversation after worker restart",
  async () => {
    const fixture = await startInstanceFixture();
    const { api } = fixture.gw;
    const id = "review-agent";
    const model = "gemini-3.1-pro";
    const agent = resolve(import.meta.dir, "../../apps/worker/src/providers/antigravity/fixtures/agent.ts");

    const runtime = {
      binaryPath: process.execPath,
      launchArgs: [agent, "acp", "--process-per-session", "--gemini-dir", join(fixture.dir, "state with spaces")],
    };

    const definition = { harness: Provider.ACP, id, label: "Review agent", kind: ProviderProfileKind.NATIVE };
    const storage = { name: "COPILOT_HOME", value: join(fixture.dir, "copilot") };

    try {
      await api.saveProviderInstance({
        ...definition,
        create: true,
        workerIds: [fixture.workerId],
        runtime,
        env: [storage],
      });

      const instance = await eventually(
        async () => {
          const { workers } = await api.getOverview({});

          return workers
            .find((w) => w.id === fixture.workerId)
            ?.providerInstances.find((p) => p.harness === Provider.ACP && p.id === id);
        },
        (row) => row?.available === true,
      );

      expect(instance).toMatchObject({ available: true, label: "Review agent" });
      const { workers } = await api.listModels({ workerId: fixture.workerId, refresh: true });
      const catalog = workers.flatMap((w) => w.profiles).find((p) => p.provider === Provider.ACP && p.profileId === id);
      expect(catalog?.models.map((m) => m.id)).toContain(model);

      const thread = await fixture.thread(Provider.ACP, id);
      expect(thread.providerThreadId).toBeTruthy();

      const send = async (text: string) => {
        const { turn } = await api.sendMessage({
          threadId: thread.id,
          text,
          model,
          permissionMode: PermissionMode.ASK,
          clientRequestId: crypto.randomUUID(),
        });

        if (!turn) throw new Error("Missing ACP turn");

        return turn.id;
      };

      const first = await send("Review with approval");

      const permission = await eventually(
        async () =>
          (await snapshot(fixture.gw, thread.id)).interactions.find(
            (i) => i.turnId === first && i.status === "pending",
          ),
        Boolean,
      );

      if (!permission) throw new Error("The ACP command did not ask for permission");
      expect(permission.toolName).toBe("File review.txt");

      for (const toolName of ["list_project_secrets", "request_secret"]) {
        const reply = await fixture.gw.core.bus.handle(
          create(AgentToolCallSchema, {
            threadId: thread.id,
            turnId: first,
            callId: crypto.randomUUID(),
            toolName,
            argumentsJson: JSON.stringify(toolName === "request_secret" ? { label: "Key", description: "Test" } : {}),
          }),
          fixture.workerId,
        );

        expect(reply).toMatchObject({ isError: true, content: expect.stringContaining("cannot use Canopy secrets") });
      }

      await api.answerInteraction({ requestId: permission.requestId, allow: false });
      expect((await fixture.finished(thread.id, first)).status).toBe("completed");
      const state = await snapshot(fixture.gw, thread.id);
      expect(
        state.items.some(
          ({ item, turnId }) =>
            turnId === first &&
            item?.content.case === "agentBusCall" &&
            item.content.value.toolName === "list_threads" &&
            !item.content.value.isError,
        ),
      ).toBe(true);

      await fixture.restartWorker();
      const resumed = await send("Recall the previous review");
      expect((await fixture.finished(thread.id, resumed)).status).toBe("completed");
      const restored = await snapshot(fixture.gw, thread.id);
      expect(restored.thread?.providerThreadId).toBe(thread.providerThreadId);
      expect(
        restored.items.flatMap(({ item, turnId }) =>
          turnId === resumed && item?.content.case === "agentMessage" ? [item.content.value.text] : [],
        ),
      ).toContain("Restored: gemini-3.1-pro, low, deny");

      await verifyBoundCommand(fixture, thread, runtime, storage);
    } finally {
      await fixture.close();
    }
  },
  45_000,
);

async function verifyBoundCommand(
  fixture: InstanceFixture,
  thread: ui.Thread,
  runtime: { binaryPath: string; launchArgs: string[] },
  storage: { name: string; value: string },
) {
  const { api } = fixture.gw;
  const harness = Provider.ACP;
  const id = thread.providerProfileId;
  const definition = { harness, id, kind: ProviderProfileKind.NATIVE, label: "Renamed", runtime, env: [storage] };
  const assignment = { harness, id, workerId: fixture.workerId };
  const otherStore = { ...storage, value: join(fixture.dir, "another store") };
  const guidance = "Create another instance and switch the thread";
  expect(
    await failure(
      api.saveProviderInstance({
        ...definition,
        runtime: { ...runtime, launchArgs: [...runtime.launchArgs, "different"] },
      }),
    ),
  ).toContain(guidance);
  expect(await failure(api.setInstanceWorker({ ...assignment, overrides: { binaryPath: "other-command" } }))).toContain(
    guidance,
  );
  expect(await failure(api.saveProviderInstance({ ...definition, env: [otherStore] }))).toContain(guidance);
  expect(await failure(api.setInstanceWorker({ ...assignment, overrides: { env: [otherStore] } }))).toContain(guidance);

  // Renaming, rotating credentials and explicitly pinning the same effective command all preserve the binding.
  const credential = { name: "OPENAI_API_KEY", value: "fixture-first", secret: true };
  await api.saveProviderInstance({ ...definition, env: [storage, credential] });
  await api.saveProviderInstance({ ...definition, env: [{ ...credential, value: "fixture-rotated" }, storage] });
  const pinned = { ...runtime, launchArgsSet: true, env: [storage] };
  await api.setInstanceWorker({ ...assignment, overrides: pinned });
  await api.saveProviderInstance({
    ...definition,
    runtime: { binaryPath: "different", launchArgs: [] },
    env: [otherStore],
  });
  expect(await failure(api.setInstanceWorker({ ...assignment, overrides: {} }))).toContain(guidance);

  // The inactive ACP session is still a return destination after switching to Codex.
  await fixture.save(Provider.CODEX, "next-account");

  const switched = await api.switchThreadProvider({
    message: { threadId: thread.id, text: "Continue the review.", clientRequestId: crypto.randomUUID() },
    expectedProvider: Provider.ACP,
    expectedProviderThreadId: thread.providerThreadId,
    expectedProviderProfileId: id,
    expectedProviderBindingId: thread.providerBindingId,
    provider: Provider.CODEX,
    providerProfileId: "native",
  });

  expect((await fixture.finished(thread.id, switched.turn!.id)).status).toBe("completed");
  expect((await api.getThread({ threadId: thread.id })).thread?.provider).toBe(Provider.CODEX);
  expect(
    await failure(api.setInstanceWorker({ ...assignment, overrides: { ...pinned, env: [otherStore] } })),
  ).toContain(guidance);
  expect(await failure(api.deleteProviderInstance({ harness, id }))).toContain(guidance);
}
