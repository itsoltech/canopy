import { useState } from "react";
import { useSession } from "../../state/session";

export function useScheduleAction(readOnly: boolean) {
  const { client, online } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return {
    disabled: readOnly || !online || busy,
    busy,
    error,
    async run(action: (api: NonNullable<typeof client>["api"]) => Promise<object>) {
      if (!client || !online || readOnly || busy) return;
      setBusy(true);
      setError("");

      try {
        await action(client.api);
      } catch {
        setError("Could not change this schedule. Check the connection and retry.");
      } finally {
        setBusy(false);
      }
    },
  };
}
