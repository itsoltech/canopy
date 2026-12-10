import { create } from "@bufbuild/protobuf";
import { AgentToolResultSchema } from "@canopy/contracts";
import type { WorkerConnection } from "@canopy/gateway/worker-link";

/** This marker stops the real gateway stream. The worker and independent grant mutations keep running. */
export function pauseStream(send: WorkerConnection["sendAuthorizedResult"]) {
  const started = Promise.withResolvers<void>();
  const cancel = new AbortController();
  const id = crypto.randomUUID();

  const block = send(id, AbortSignal.any([cancel.signal, AbortSignal.timeout(10_000)]), {
    authorize: () => {
      started.resolve();

      return new Promise<void>(() => {});
    },
    read: () => create(AgentToolResultSchema, { callId: id }),
  }).catch(started.reject);

  return {
    started: started.promise,
    release: async () => {
      cancel.abort();
      await block;
    },
  };
}
