import { useEffect, useMemo, useState } from "react";
import type { ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { useSession } from "../../state/session";
import { useAppActive } from "../../ui/active";

type ActivityResult = { status: "ready"; data: ui.GetOwnerActivityResponse } | { status: "unavailable" | "error" };

export function useOwnerActivity() {
  const { client, epoch } = useSession();
  const active = useAppActive();
  const [revision, setRevision] = useState(0);
  const read = useMemo(() => ({ client, epoch, revision }), [client, epoch, revision]);
  const [settled, setSettled] = useState<{ read: typeof read; result: ActivityResult }>();

  useEffect(() => {
    if (!read.client || !active) return;
    const controller = new AbortController();
    const { signal } = controller;

    void read.client.api.getOwnerActivity({}, { signal, timeoutMs: 40_000 }).then(
      (data) => {
        if (!signal.aborted) setSettled({ read, result: { status: "ready", data } });
      },
      (cause) => {
        if (signal.aborted) return;
        const status = ConnectError.from(cause).code === Code.Unimplemented ? "unavailable" : "error";
        setSettled({ read, result: { status } });
      },
    );

    return () => controller.abort();
  }, [active, read]);

  const reload = () => setRevision((value) => value + 1);
  const sameSession = settled?.read.client === client && settled?.read.epoch === epoch;
  const data = sameSession && settled?.result.status === "ready" ? settled.result.data : undefined;
  const status = settled?.read === read ? settled.result.status : "loading";

  return { data, status, reload };
}
