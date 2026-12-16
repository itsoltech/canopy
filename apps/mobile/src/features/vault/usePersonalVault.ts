import { useEffect, useRef, useState } from "react";
import { useIsFocused } from "expo-router";
import * as Linking from "expo-linking";
import { equals } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import { splitId } from "@canopy/domain/computers";
import { useSharedQuery } from "../../state/queries";
import { useSession } from "../../state/session";
import { checkout, type grantOptions } from "./fields";

const prefix = "GetPersonalVault:";

type Grant = ReturnType<typeof grantOptions>;

type Edit =
  | {
      action: "save" | Grant["save"];
      name: string;
      origin: string;
      kind: string;
      values: Record<string, string>;
    }
  | { action: Grant["action"] | "delete"; entryId: string }
  | { action: "revoke"; grantId: string }
  | { action: "decline" | "report_paid" };

export type Vault = ReturnType<typeof usePersonalVault>;

/** Only metadata enters the pairing’s in-memory query cache. */
export function usePersonalVault(botId: string, disabled: boolean, requestId = "") {
  const { client, queries, active, online } = useSession();
  const focused = useIsFocused();
  const local = !!botId && !splitId(botId).node && !splitId(requestId).node;
  const enabled = !!client && local && active && online && focused && !disabled;
  const key = prefix + JSON.stringify([botId, requestId]);
  const scope = requestId ? { botId, requestId } : { botId };

  const read = useSharedQuery(key, (signal) => client!.api.getPersonalVault(scope, { signal }), enabled, 0);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);
  const lifetime = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    lifetime.current = controller;

    return () => controller.abort();
  }, [enabled, key, client]);

  const data = local ? read.data : undefined;
  const request = data?.request?.id === requestId && data.request.botId === botId ? data.request : undefined;
  const locked = !enabled || busy || read.loading || read.stale || !!read.error || !data;

  async function run(edit: Edit | "checkout") {
    const signal = lifetime.current?.signal;

    if (!client || !data || locked || running.current || !signal || signal.aborted) return false;

    if (requestId && request?.status !== "pending") return false;
    running.current = true;
    setBusy(true);
    setError("");

    try {
      if (request || (edit !== "checkout" && (edit.action === "delete" || edit.action === "revoke"))) {
        const fresh = await client.api.getPersonalVault(scope, { signal });
        signal.throwIfAborted();

        if (!stillCurrent(data, fresh, edit)) {
          queries.set(key, fresh);
          setError("The vault changed. Review the details before trying again.");

          return false;
        }
      }

      if (edit === "checkout") {
        const url = request && checkout(request);

        if (!url || request?.operation !== "payment") return false;
        await Linking.openURL(url);

        return true;
      }

      const result = await client.api.updatePersonalVault({ ...edit, ...scope });

      queries.set(key, result);
      queries.invalidate((other) => other !== key && other.startsWith(prefix));

      return !signal.aborted;
    } catch {
      queries.invalidate(key);

      if (!signal.aborted)
        setError(
          edit === "checkout"
            ? "Could not open checkout. Check the connection and try again."
            : "Canopy could not confirm the change. Check the vault before trying again.",
        );

      return false;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return {
    data,
    request,
    locked,
    busy,
    run,
    error,
    unavailable: !enabled,
    failed: !!read.error,
    retry: () => void read.reload().catch(() => {}),
  };
}

// A confirmation can stay open while another device changes the grants it lists.
function stillCurrent(data: bots.PersonalVault, fresh: bots.PersonalVault, edit: Edit | "checkout") {
  // History can advance without changing any entry or permission in the confirmation.
  if (!data.request)
    return equals(
      bots.PersonalVaultSchema,
      { ...data, activity: [], nextActivityCursor: "" },
      { ...fresh, activity: [], nextActivityCursor: "" },
    );

  if (!fresh.request || !equals(bots.VaultRequestSchema, data.request, fresh.request)) return false;

  if (edit === "checkout" || !("entryId" in edit)) return true;
  const selected = data.entries.find((entry) => entry.id === edit.entryId);
  const saved = fresh.entries.find((entry) => entry.id === edit.entryId);

  return selected && saved && equals(bots.VaultEntrySchema, selected, saved);
}
