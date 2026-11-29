import { useEffect, useMemo, useReducer } from "react";
import type { ui } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { modelSections } from "../models/catalog";
import { mergedAdvisorSections } from "./advisor";

/** Advisor models of these workers, kept current while shown (one worker for a thread, every worker for defaults). */
export function useAdvisorSections(workers: readonly ui.Worker[]) {
  const { client, modelCatalog } = useSession();
  const [tick, changed] = useReducer((n: number) => n + 1, 0);

  const key = workers.flatMap((worker) => (worker.online ? [worker.id] : [])).join(" ");

  useEffect(() => {
    const unsubscribe = modelCatalog.subscribe(changed);

    return () => void unsubscribe();
  }, [modelCatalog]);

  useEffect(() => {
    if (!client || !key) return;
    const ids = key.split(" ");

    for (const id of ids) void modelCatalog.load(id).catch(() => undefined);
    const releases = ids.map((id) => modelCatalog.watch(id));

    return () => releases.forEach((release) => release());
  }, [client, modelCatalog, key]);

  return useMemo(
    () => mergedAdvisorSections(workers.map((worker) => modelSections(worker, modelCatalog.peek(worker.id)))),
    // `tick` marks a change of the catalogs this reads (the cache is mutable).
    [workers, modelCatalog, tick],
  );
}
