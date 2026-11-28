import { expect, test } from "bun:test";
import { Provider } from "@canopy/contracts";
import { dockerAvailable } from "@canopy/db/testing";
import { GatewayStore } from "@canopy/gateway/store";
import { coreDeliver } from "../../apps/gateway/src/core/core-commands.ts";
import { eventually, startTestGateway } from "./support/gateway.ts";

test.skipIf(!dockerAvailable)(
  "downlevel rewinds stay unbound and a downgrade cannot execute a pending bound Undo",
  async () => {
    const gw = await startTestGateway({ worker: { hello: { capabilities: ["thread_rewind_v1"] } } });

    try {
      const projectId = (await gw.api.createProject({ name: "Rewind compatibility" })).project!.id;

      const connect = (modern: boolean) =>
        gw.connect(gw.workerId, gw.workerCredential, undefined, {
          resumeJournal: true,
          hello: { capabilities: modern ? ["thread_rewind_v1", "thread_provider_switch_v1"] : ["thread_rewind_v1"] },
        });

      let worker = gw.worker;

      const ws = (await gw.api.createWorkspace({ projectId, workerId: gw.workerId, rootPath: "/repo/older" }))
        .workspace!;

      const thread = (
        await gw.api.createThread({ projectId, workspaceId: ws.id, provider: Provider.CODEX, initialMessage: "First" })
      ).thread!;

      const snapshot = () => gw.runtime.runPromise(GatewayStore.use((store) => store.snapshot(thread.id)));
      const current = async () => (await gw.api.getThread({ threadId: thread.id })).thread!;
      const before = await eventually(snapshot, (s) => s.turns[0]?.status === "completed");
      const originalSession = (await current()).providerThreadId;
      const request = { threadId: thread.id, turnId: before.turns[0]!.id, clientRequestId: "legacy-rewind" };
      const rewind = await gw.api.rewindThread(request);
      expect(rewind.status).toBe("completed");
      expect((await current()).providerBindingId).toBe("");
      worker.link.close();
      worker = await connect(true);
      const undo = await gw.api.restoreThreadRewind({ threadId: thread.id, rewindId: rewind.rewindId });
      expect(undo.status).toBe("restored");
      const generation = (await current()).providerBindingId;
      expect(generation).toBeTruthy();

      const again = await gw.api.rewindThread({ ...request, clientRequestId: "upgraded-rewind" });

      const pending = await gw.runtime.runPromise(
        GatewayStore.use((store) => store.beginRestoreRewind(gw.userId, thread.id, again.rewindId)),
      );

      worker.link.close();
      worker = await connect(false);
      await coreDeliver(gw.core, gw.workerId, pending.command!);
      expect(worker.commands.some((c) => c.case === "rewindThread")).toBe(false);
      expect((await gw.api.getThreadRewind({ threadId: thread.id, rewindId: again.rewindId })).status).toBe(
        "restoring",
      );
      worker.link.close();
      await connect(true);
      await coreDeliver(gw.core, gw.workerId, pending.command!);

      const restored = await eventually(current, (s) => s.providerBindingId === pending.command!.commandId);

      expect(restored.providerBindingId).toBe(pending.command!.commandId);
      expect(restored.providerThreadId).toBe(originalSession);
    } finally {
      await gw.close();
    }
  },
  60_000,
);
