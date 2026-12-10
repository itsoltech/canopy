import { equals } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { ui } from "@canopy/contracts";
import { useSharedQuery } from "../../state/queries";
import { useSession } from "../../state/session";
import { useVisibility } from "../../ui/viewport";

const emptyFindings: ui.BotFinishFinding[] = [];

function sameFindings(a: readonly ui.BotFinishFinding[], b: readonly ui.BotFinishFinding[]): boolean {
  if (a === b) return true;

  if (a.length !== b.length) return false;

  for (let i = 0; i < a.length; i++) {
    if (!equals(ui.BotFinishFindingSchema, a[i], b[i])) return false;
  }

  return true;
}

export type FinishScope = "room" | "bot" | "project";

export function finishScope(kind: FinishScope, id: string) {
  const name = { room: "roomId", bot: "botId", project: "projectId" } as const;

  return { target: { case: name[kind], value: id } };
}

export function useFinishAccess(enabled = true) {
  const { client } = useSession();

  const caps = useSharedQuery(
    "GetClientCapabilities",
    (signal) => client!.api.getClientCapabilities({}, { signal }),
    !!client && enabled,
    30_000,
  );

  const methods = caps.data?.methods;

  return {
    read: !!methods?.includes("GetBotFinishPolicy"),
    write: !!methods?.includes("UpdateBotFinishPolicy"),
    findings: !!methods?.includes("ListBotFinishFindings"),
  };
}

/** Findings carry permission-sensitive excerpts. Drop them on a failed read, a scope change or leaving the foreground. */
export function useFinishFindings(kind: FinishScope, id: string, enabled: boolean) {
  const { client, active, online, epoch, pairingSignal, expired } = useSession();
  const onExpired = useEffectEvent(expired);
  const visible = useVisibility();
  const [revision, retry] = useState(0);
  const read = enabled && active && online && visible && !!id;
  const scope = useMemo(() => ({ kind, id, client, read, epoch, revision }), [kind, id, client, read, epoch, revision]);
  const [snapshot, setSnapshot] = useState<{ scope: typeof scope; items: ui.BotFinishFinding[]; failed: boolean }>();
  useEffect(() => {
    if (!read || !client) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, pairingSignal]);
    let pending = false;

    async function refresh() {
      if (pending || !client) return;
      pending = true;

      try {
        const { findings } = await client.domains.bots.listBotFinishFindings(
          { scope: finishScope(kind, id) },
          { signal },
        );

        if (!signal.aborted) {
          setSnapshot((previous) => {
            if (previous?.scope === scope && !previous.failed && sameFindings(previous.items, findings))
              return previous;

            return { scope, items: findings.length ? findings : emptyFindings, failed: false };
          });
        }
      } catch (cause) {
        if (signal.aborted) return;
        setSnapshot((previous) =>
          previous?.scope === scope && previous.failed ? previous : { scope, items: emptyFindings, failed: true },
        );

        if (ConnectError.from(cause).code === Code.Unauthenticated) void onExpired(client);
      } finally {
        pending = false;
      }
    }

    void refresh();
    const timer = setInterval(() => void refresh(), 15000);

    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [scope, client, kind, id, read, pairingSignal]);
  const current = snapshot?.scope === scope ? snapshot : undefined;

  return {
    items: current?.items ?? emptyFindings,
    failed: current?.failed,
    loading: read && !current,
    retry: () => retry((n) => n + 1),
  };
}
