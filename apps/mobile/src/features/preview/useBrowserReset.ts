import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSession } from "../../state/session";
import { markBrowserControl } from "./browser-lock";

type Phase = "controlled" | "blocked" | "failed" | undefined;

// Mounted only for a local takeover attempt. Probe once per outcome, never per frame.
export function useBrowserReset(threadId: string, phase: Phase, onReset: () => void) {
  const { client, queries } = useSession();
  const [status, setStatus] = useState<"idle" | "pending" | "failed">("idle");
  const pending = useRef<AbortController | null>(null);
  const [check, setCheck] = useState(0);

  const scope = useMemo(
    () => (client && phase && status === "idle" ? { client, threadId, phase, check } : undefined),
    [client, threadId, phase, status, check],
  );

  const ticket = useRef<{ scope: NonNullable<typeof scope>; token: string } | null>(null);
  const [offer, setOffer] = useState<{ scope: NonNullable<typeof scope>; available: boolean }>();
  const [confirmation, setConfirmation] = useState<typeof offer>();

  useLayoutEffect(() => {
    if (!scope || pending.current) return;
    const controller = new AbortController();
    const { signal } = controller;

    async function probe(target: NonNullable<typeof scope>) {
      try {
        const { token } = await target.client.api.resetThreadBrowser(
          { threadId: target.threadId },
          { signal, timeoutMs: 15_000 },
        );

        if (signal.aborted) return;

        if (token) ticket.current = { scope: target, token };
        setOffer({ scope: target, available: !!token });
      } catch {
        if (!signal.aborted) setOffer({ scope: target, available: false });
      }
    }

    void probe(scope);

    return () => {
      controller.abort();
      ticket.current = null;
    };
  }, [scope]);

  // A reset can close the watch before its unary response. Only leaving this attempt cancels the RPC.
  useLayoutEffect(() => () => pending.current?.abort(), []);

  const available = !!offer?.available && offer.scope === scope;
  const confirming = available && confirmation === offer;

  async function submit() {
    const current = ticket.current;

    if (!confirming || !current || current.scope !== scope || pending.current) return;
    ticket.current = null;
    const controller = new AbortController();
    pending.current = controller;
    setStatus("pending");

    try {
      await scope.client.api.resetThreadBrowser(
        { threadId, token: current.token },
        { signal: controller.signal, timeoutMs: 40_000 },
      );

      if (controller.signal.aborted) return;
      markBrowserControl(queries, threadId, false);
      onReset();
    } catch {
      if (!controller.signal.aborted) setStatus("failed");
    } finally {
      pending.current = null;
    }
  }

  return {
    available,
    unavailable: phase === "blocked" && offer?.scope === scope && !offer?.available,
    open: () => setConfirmation(offer),
    confirming,
    cancel: () => setConfirmation(undefined),
    submit,
    pending: status === "pending",
    failed: status === "failed",
    checkAgain: () => setCheck((value) => value + 1),
    retry: () => setStatus("idle"),
  };
}
