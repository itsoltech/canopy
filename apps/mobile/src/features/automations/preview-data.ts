import type { Scenario } from "@canopy/domain/automation-testing";
import { Code, ConnectError } from "@connectrpc/connect";
import { useEffect, useRef, useState } from "react";
import { useSession } from "../../state/session";
import type { SettingsApi } from "../settings/resource";

const upgrade = "Update Canopy on your gateway to use this feature.";

// Mount only after the owner opens a sheet. Keep records and scenarios out of the session cache.
export function usePreviewRead<T>(read: (api: SettingsApi, signal: AbortSignal) => Promise<T>, failure: string) {
  const { client } = useSession();
  const api = client?.api;
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);

  useEffect(() => {
    if (!api) return;
    const controller = new AbortController();
    const { signal } = controller;
    void read(api, signal).then(
      (result) => {
        if (signal.aborted) return;
        setData(result);
        setError("");
      },
      (cause) => {
        if (!signal.aborted) setError(ConnectError.from(cause).code === Code.Unimplemented ? upgrade : failure);
      },
    );

    return () => controller.abort();
  }, [api, read, failure, attempt]);

  function refresh() {
    setData(undefined);
    setError("");
    retry((i) => i + 1);
  }

  return { data, error: api ? error : "Reconnect to your gateway to try again.", refresh };
}

export function useScenarioSave(automationId: string) {
  const { client } = useSession();
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => () => pending.current?.abort(), []);

  async function save(revision: number, scenarios: Scenario[]) {
    if (!client || pending.current) return false;
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    setBusy(true);
    setError("");

    try {
      await client.api.saveAutomationScenarios({ automationId, revision, scenarios }, { signal, timeoutMs: 30_000 });

      return !signal.aborted;
    } catch (cause) {
      if (!signal.aborted) {
        const { code, rawMessage } = ConnectError.from(cause);

        if (code === Code.Unimplemented) setError(upgrade);
        else if (
          code === Code.InvalidArgument &&
          rawMessage === "These test scenarios changed. Reload them and try again."
        )
          setError("These scenarios changed. Refresh the list before trying again.");
        else if (code === Code.InvalidArgument)
          setError("Canopy couldn’t save these scenarios. Check the size of your test data.");
        else setError("Canopy couldn’t confirm the change. Refresh the list before trying again.");
      }

      return false;
    } finally {
      pending.current = null;

      if (!signal.aborted) setBusy(false);
    }
  }

  return { save, busy, error, clear: () => setError("") };
}
