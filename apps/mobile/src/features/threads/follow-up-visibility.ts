import { useEffect, useState } from "react";
import { decodeDismissals } from "@canopy/client-state/discovery/answer-records";
import { withAnswerStorage } from "./answer-storage";

export function useFollowUpVisibility(scope: string, enabled: boolean) {
  const [loaded, setLoaded] = useState<{ scope: string; ids: ReadonlySet<string> }>();

  useEffect(() => {
    if (!enabled) return;
    let active = true;

    void withAnswerStorage(scope, "dismissals", (raw) => new Set(decodeDismissals(raw ?? "[]")))
      .then((ids) => {
        if (active) setLoaded({ scope, ids });
      })
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, [scope, enabled]);

  const ids = loaded?.scope === scope ? loaded.ids : undefined;

  function dismiss(id: string) {
    if (!ids) return;
    setLoaded({ scope, ids: new Set([...ids, id]) });
    void withAnswerStorage(scope, "dismissals", (raw, write) => {
      const next = new Set(decodeDismissals(raw ?? "[]"));
      next.add(id);

      return write(JSON.stringify([...next]));
    }).catch(() => undefined);
  }

  return { hidden: (id: string) => !ids || ids.has(id), dismiss };
}
