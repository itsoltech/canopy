import { useEffect, useRef, useState } from "react";
import type { ui } from "@canopy/contracts";
import { checkCliTargets, cliInstallRequest, cliRowKey, type CliCheckTarget } from "@canopy/domain/release/cli-updates";
import { useSession } from "../../state/session";

interface Outcome {
  busy?: boolean;
  detail?: string;
  note?: string;
}

export function useCliActions(onChanged?: () => void) {
  const { client } = useSession();
  const pending = useRef(new Map<string, AbortController>());
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});

  useEffect(() => {
    const requests = pending.current;
    setOutcomes({});

    return () => {
      for (const controller of requests.values()) controller.abort();
      requests.clear();
    };
  }, [client]);

  async function run(key: string, action: (signal: AbortSignal) => Promise<{ skipped: string[] }>, note = "") {
    if (!client || pending.current.has(key)) return;
    const controller = new AbortController();
    pending.current.set(key, controller);
    const update = (outcome: Outcome) => setOutcomes((previous) => ({ ...previous, [key]: outcome }));
    update({ busy: true });

    try {
      const result = await action(controller.signal);

      if (!controller.signal.aborted) {
        update(result.skipped.length ? { detail: result.skipped.join("\n") } : { note });
        onChanged?.();
      }
    } catch (cause) {
      if (!controller.signal.aborted) update({ detail: cause instanceof Error ? cause.message : String(cause) });
    } finally {
      if (pending.current.get(key) === controller) pending.current.delete(key);
    }
  }

  return {
    outcomes,
    check(workerId = "", targets: readonly CliCheckTarget[] = [{ id: workerId, name: "" }]) {
      if (client)
        return run(
          `check/${workerId}`,
          (signal) =>
            checkCliTargets(targets, (workerId) =>
              client.api.checkCliUpdates({ workerId }, { signal, timeoutMs: 70_000 }),
            ),
          "Check complete",
        );
    },
    install(worker: ui.Worker, item: ui.WorkerCliTool, bulk = false) {
      const request = cliInstallRequest(worker, item, bulk);

      if (request && client && item.tool)
        return run(cliRowKey(worker.id, item.tool), async (signal) => {
          if ("tool" in request) {
            await client.api.installAgentTool(request, { signal, timeoutMs: 30_000 });

            return { skipped: [] };
          }

          return client.api.installCli(request, { signal, timeoutMs: 70_000 });
        });
    },
  };
}
