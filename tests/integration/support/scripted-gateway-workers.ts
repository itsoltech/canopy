import { GatewayStore, InstanceStore } from "@canopy/gateway/store";
import { openGatewayLink } from "@canopy/worker/gateway-link";
import type { CoreRuntime } from "../../../apps/gateway/src/core/core-context.ts";
import type { startGatewayRpc } from "./gateway-rpc.ts";
import {
  eventually,
  SCRIPTED_ATTACHMENTS_ROOT,
  ScriptedWorker,
  type ScriptedWorkerOptions,
} from "./scripted-worker.ts";

export async function connectScriptedWorkers(
  runtime: CoreRuntime,
  rpc: Pick<Awaited<ReturnType<typeof startGatewayRpc>>, "api" | "grpcUrl">,
  userId: string,
  workerOptions?: ScriptedWorkerOptions,
  storage?: { workerId: string; workerCredential: string },
) {
  const addWorker = async (name: string, allowedRoots?: string[]) => {
    const added = await runtime.runPromise(GatewayStore.use((s) => s.addWorker({ name, ownerUserId: userId })));
    await runtime.runPromise(
      GatewayStore.use((s) =>
        s.setWorkerConfig(
          added.workerId,
          { ...(allowedRoots && { allowedRoots }), codex: { enabled: true }, claude: { enabled: true } },
          userId,
        ),
      ),
    );
    // Its effective provider instances (the built-in native ones, all workers).
    await runtime.runPromise(InstanceStore.use((s) => s.sync(userId, [added.workerId])));

    return added;
  };

  const workers: ScriptedWorker[] = [];

  const connect = async (workerId: string, credential: string, os?: string, options?: ScriptedWorkerOptions) => {
    const worker = new ScriptedWorker(
      await openGatewayLink({
        baseUrl: rpc.grpcUrl,
        credential,
        hello: {
          workerId,
          journalId: `journal-${workerId.slice(-6)}`,
          attachmentsRoot: SCRIPTED_ATTACHMENTS_ROOT,
          scratchRoot: "/worker-data/scratch",
          homeDirectory: "/home/test",
          ...(os && {
            host: { os },
            ...(os === "win32" && { scratchRoot: "C:\\worker-data\\scratch", homeDirectory: "C:\\Users\\test" }),
          }),
          ...options?.hello,
          ...(options?.secretsDataDir && { capabilities: [...(options.hello?.capabilities ?? []), "thread_secrets"] }),
        },
      }),
      options,
    );

    workers.push(worker);

    return worker;
  };

  const disconnect = () => {
    for (const worker of workers) {
      worker.link.close();
      worker.secrets?.close();
    }
  };

  try {
    const laptop = storage
      ? { workerId: storage.workerId, credential: storage.workerCredential }
      : await addWorker("laptop");

    const worker = await connect(laptop.workerId, laptop.credential, undefined, workerOptions);

    // Directory validation can finish before configuration/catalog delivery. Return a ready fixture.
    const configured = await eventually(
      async () =>
        (await rpc.api.getOverview({})).workers.some((w) => w.id === laptop.workerId && w.appliedVersion > 0n),
      Boolean,
    );

    if (!configured) throw new Error("Scripted worker did not acknowledge its configuration");

    const catalogued = await eventually(
      async () =>
        (await rpc.api.listModels({})).workers.some((w) => w.workerId === laptop.workerId && w.configVersion > 0n),
      Boolean,
    );

    if (!catalogued) throw new Error("Scripted worker did not publish its model catalog");

    return { worker, workerId: laptop.workerId, workerCredential: laptop.credential, addWorker, connect, disconnect };
  } catch (error) {
    disconnect();
    throw error;
  }
}
