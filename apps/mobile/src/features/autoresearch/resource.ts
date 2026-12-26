import {
  parseResearchDelta,
  type ResearchConfig,
  type ResearchRun,
  type ResearchTrial,
} from "@canopy/domain/autoresearch";
import { historyPage, loadTrials, markTrial, syncRun, type ResearchRequest } from "@canopy/ui/autoresearch-client";
import { researchPlans } from "@canopy/ui/autoresearch-plans";
import { Code, ConnectError } from "@connectrpc/connect";
import { randomUUID } from "expo-crypto";
import { useIsFocused } from "expo-router";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useSession } from "../../state/session";
import { useOverviewEvents } from "../../state/overview-bus";
import { useSharedQuery } from "../../state/queries";
import { useQueryRefresh } from "../../state/query-refresh";
import { forgetRun, historyKey, historyPageKey, invalidateRun, runKey } from "./run-cache";

type Control = "pause" | "resume" | "stop";

type Action = Control | "start" | "mark" | "enqueue" | "delete";

const unsupported = "Update Canopy on your gateway to use Autoresearch.";

function unsupportedAction(error: ConnectError) {
  return (
    error.code === Code.Unimplemented ||
    (error.code === Code.InvalidArgument &&
      (error.rawMessage === "Choose a research action." || error.rawMessage === "Choose a scenario action."))
  );
}

function missingRun(error: ConnectError) {
  return (
    error.code === Code.NotFound ||
    (error.code === Code.InvalidArgument && error.rawMessage === "Research run not found. Refresh the list.")
  );
}

export function researchFailure(cause: unknown, fallback: string, context?: "setup") {
  if (cause instanceof ConnectError) {
    if (unsupportedAction(cause)) return unsupported;

    if (context === "setup" && missingRun(cause))
      return "A source run is no longer available. Use the default baseline, change the starting cache or remove saved inputs.";

    if (
      (cause.code === Code.InvalidArgument || cause.code === Code.FailedPrecondition) &&
      !/\bjson\b|[{}]/i.test(cause.rawMessage)
    )
      return cause.rawMessage;

    if (cause.code === Code.PermissionDenied) return "Access denied. Reconnect to your gateway.";
  }

  return fallback;
}

function actionFailure(action: Action, cause: unknown) {
  if (action === "mark") return "Couldn’t update the pin. Check your connection and try again.";

  if (action === "delete") {
    if (unsupportedAction(ConnectError.from(cause))) return "Update Canopy on your gateway to delete runs.";

    return researchFailure(cause, "Couldn’t confirm deletion. Check the run history before trying again.");
  }

  return researchFailure(
    cause,
    action === "enqueue"
      ? "Couldn’t confirm the change. Check the queue before adding the hypothesis again."
      : "Couldn’t confirm the change. Check the run history before trying again.",
    action === "start" ? "setup" : undefined,
  );
}

export function useResearchRequest(): ResearchRequest {
  const { client, queries } = useSession();

  return useCallback<ResearchRequest>(
    async (action, runId, configJson, signal) => {
      if (!client) throw new Error("Not paired");

      // Validation, start and restore can each copy or verify large files on the worker.
      const timeoutMs = ["validate", "start", "restore"].includes(action)
        ? 660_000
        : ["pause", "resume", "stop", "enqueue", "delete"].includes(action)
          ? 160_000
          : 40_000;

      try {
        const result = await client.api.autoresearch({ action, runId, configJson }, { signal, timeoutMs });

        return result.dataJson;
      } catch (cause) {
        // A terminal run may have disappeared on another device since its last sync.
        if (
          ["details", "export", "restore"].includes(action) &&
          !signal?.aborted &&
          missingRun(ConnectError.from(cause))
        )
          invalidateRun(queries, runId);

        throw cause;
      }
    },
    [client, queries],
  );
}

export function useResearchPlans() {
  const request = useResearchRequest();

  return useMemo(() => researchPlans(request), [request]);
}

function useRead<T>(
  key: string,
  fetch: (request: ResearchRequest, signal: AbortSignal) => Promise<T>,
  interval: (value: T) => number,
  enabled = true,
) {
  const { client, active, online, queries } = useSession();
  const request = useResearchRequest();
  const focused = useIsFocused();
  const visible = Boolean(enabled && focused && active && online && client);

  const read = useSharedQuery(
    key,
    async (signal) => {
      try {
        return await fetch(request, signal);
      } catch (cause) {
        const error = ConnectError.from(cause);

        if (unsupportedAction(error)) return null;

        if (!signal.aborted && key.startsWith(historyKey + ":") && missingRun(error)) {
          queries.forget(historyPageKey);

          // A successful empty read replaces even a previously loaded run.
          return undefined;
        }

        throw cause;
      }
    },
    visible,
    0,
  );

  // Page and run keys belong to this mounted screen. Stop an in-flight
  // multi-page sync when covered, retaining the last complete cursor on return.
  useEffect(() => {
    if (key === historyKey || visible) return;
    const { loading, data } = queries.snapshot<T | null>(key);

    if (!loading) return;
    queries.forget(key, false);

    if (data) queries.set(key, data, true);
  }, [queries, key, visible]);

  useEffect(
    () => () => {
      if (key !== historyKey) queries.forget(key, false);
    },
    [key, queries],
  );

  const every = read.data ? interval(read.data) : 0;
  useQueryRefresh(key, every, visible && every > 0 && !read.error && !read.loading);

  const error = !online
    ? "You’re offline. Reconnect to see the latest results."
    : read.error
      ? key.startsWith(historyKey + ":")
        ? "Couldn’t load this run. Check the connection or return to the run history."
        : "Couldn’t load the run history. Check your connection and try again."
      : read.data === null
        ? unsupported
        : "";

  return {
    data: read.data ?? undefined,
    missing: read.loaded && read.data === undefined,
    loading: read.loading,
    error,
    refresh: () => {
      if (!visible) return;

      // A restored database can have a lower revision. Retry from a clean index.
      if (read.error && key.startsWith(historyKey + ":")) queries.forget(key, false);

      void read.reload().catch(() => {});
    },
  };
}

export function useResearchHistory(drafting = false, before = "") {
  const { queries } = useSession();
  useOverviewEvents(({ change }) => {
    if (change.case === "autoresearchDeleted") queries.forget(historyPageKey);
  });
  const screen = useId();
  const key = before ? historyKey + "/" + screen + "/" + before : historyKey;

  return useRead(
    key,
    (request, signal) => historyPage(request, before, signal),
    () => (drafting || before ? 0 : 15000),
  );
}

export function useResearchRun(id: string) {
  const { queries } = useSession();
  const key = runKey(id) + useId();

  return useRead(
    key,
    (request, signal) => syncRun(request, id, queries.snapshot<ResearchRun | null>(key).data ?? undefined, signal),
    (run) => {
      if (run.status === "running") return 3500;

      // Pool cleanup is a separate update after the terminal trial.
      const releasing = run.infrastructure?.nodes.some(
        (node) => node.pool && !["released", "failed"].includes(node.status),
      );

      return run.status === "paused" || releasing ? 12000 : 0;
    },
  );
}

// Only an output selection needs the full trial. Saved inputs live in the header.
export function useCloneSource(id: string, index?: number, files = false) {
  const key = runKey(id) + useId();

  return useRead(
    key,
    async (request, signal) => {
      const until = Math.max(0, index ?? 0);
      const bounds = JSON.stringify({ revision: -1, after: index === undefined || files ? until : until - 1, until });
      const { run } = parseResearchDelta(await request("sync", id, bounds, signal));

      if (!run || run.id !== id) throw new Error("Run unavailable");

      if (files && index !== undefined && index >= 0)
        return { ...run, trials: await loadTrials(request, id, [index], signal) };

      return run;
    },
    () => 0,
    !!id,
  );
}

// A full trial can be large. Keep only the open selection and cancel a read when switching rounds.
export function useTrialDetails(id: string, trials: readonly ResearchTrial[]) {
  const request = useResearchRequest();
  const { active, online } = useSession();
  const focused = useIsFocused();
  const [values, setValues] = useState<readonly ResearchTrial[]>();
  const [error, setError] = useState(false);
  const [attempt, retry] = useState(0);
  // The details component is keyed by selection and verdict.
  const [ids] = useState(() => trials.flatMap((trial) => (trial.brief ? [trial.index] : [])));

  useEffect(() => {
    if (!ids.length || !active || !online || !focused || values) return;
    const controller = new AbortController();

    void loadTrials(request, id, ids, controller.signal).then(
      (result) => {
        if (controller.signal.aborted) return;

        if (ids.every((index) => result.some((trial) => trial.index === index))) setValues(result);
        else setError(true);
      },
      () => {
        if (!controller.signal.aborted) setError(true);
      },
    );

    return () => controller.abort();
  }, [id, request, ids, active, online, focused, attempt, values]);

  return {
    data:
      !ids.length || values
        ? trials.map((trial) => values?.find((item) => item.index === trial.index) ?? trial)
        : undefined,
    error: error || !online,
    retry: () => {
      setError(false);
      retry(attempt + 1);
    },
  };
}

export function useResearchAction() {
  const { client, queries, online } = useSession();
  const call = useResearchRequest();
  const [busy, setBusy] = useState<Action>();
  const [error, setError] = useState("");
  const pending = useRef<AbortController | undefined>(undefined);
  const start = useRef<{ configJson: string; id: string } | undefined>(undefined);
  const mounted = useRef(false);
  const focused = useIsFocused();
  const visible = useRef(focused);

  useEffect(() => {
    visible.current = focused;
  }, [focused]);
  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
      pending.current?.abort();
    };
  }, []);

  async function send(
    action: Action,
    runId: string,
    configJson = "",
    onSuccess?: (id: string) => void,
    pin?: ResearchTrial,
  ) {
    if (!client || queries.disposed || !mounted.current || pending.current || !visible.current) return;

    if (!online) {
      setError("Reconnect to your gateway and try again.");

      return;
    }

    const request = new AbortController();
    pending.current = request;
    setBusy(action);
    setError("");
    let removed: "deleted" | "missing" | undefined;

    try {
      if (action === "delete") {
        // Keep the result even if the screen closes before the gateway confirms deletion.
        await call("delete", runId, "");
        removed = "deleted";

        return;
      }

      if (action === "enqueue") {
        await researchPlans((method, id, payload) => call(method, id, payload, request.signal)).enqueue(
          runId,
          configJson,
        );
      } else if (pin) {
        await markTrial(
          (method, id, payload) => call(method, id, payload, request.signal),
          runId,
          pin.index,
          !pin.marked,
        );
      } else {
        await call(action, runId, configJson, request.signal);
      }

      // Control responses can omit the index. Keep the last complete sync cursor.
      if (!queries.disposed && mounted.current && visible.current) onSuccess?.(runId);
    } catch (cause) {
      if (action === "delete" && missingRun(ConnectError.from(cause))) removed = "missing";
      else if (mounted.current) setError(actionFailure(action, cause));
    } finally {
      pending.current = undefined;

      if (mounted.current) setBusy(undefined);

      if (!queries.disposed) {
        if (removed) {
          const leaving = removed === "deleted" && mounted.current && visible.current;
          forgetRun(queries, runId, leaving);

          if (leaving) onSuccess?.(runId);
        } else {
          queries.invalidate(action === "delete" ? historyPageKey : historyKey);
          invalidateRun(queries, runId);
        }
      }
    }
  }

  return {
    busy,
    error,
    online,
    remove: (id: string, removed: () => void) => void send("delete", id, "", removed),
    control: (action: Control, id: string) => void send(action, id),
    mark: (id: string, trial: ResearchTrial) => void send("mark", id, "", undefined, trial),
    enqueue: (id: string, hypothesis: string, added: () => void) => void send("enqueue", id, hypothesis, added),
    create: (config: ResearchConfig, created: (id: string) => void) => {
      const configJson = JSON.stringify(config);

      // A lost response can mean a successful start. Replay the same id until the draft changes.
      if (start.current?.configJson !== configJson) start.current = { configJson, id: randomUUID() };
      void send("start", start.current.id, configJson, created);
    },
  };
}

export function useRunDeletion(run: ResearchRun) {
  const action = useResearchAction();
  const { queries } = useSession();

  // A role thread can disappear on its own or with the whole run on another device.
  // Check the run once on that event instead of polling completed runs.
  useOverviewEvents(({ change }) => {
    if (action.busy) return;

    if (change.case === "autoresearchDeleted" && change.value === run.id.toLowerCase()) {
      forgetRun(queries, run.id, false);

      return;
    }

    if (change.case !== "thread" || !change.value.deletedAt) return;
    const id = change.value.id;

    if (id === run.threadId || id === run.reviewThreadId || id === run.implementerThreadId)
      invalidateRun(queries, run.id);
  });

  return action;
}
