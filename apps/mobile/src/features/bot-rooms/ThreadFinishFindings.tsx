import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { ui } from "@canopy/contracts";
import { useAppearance } from "../../state/appearance";
import { FinishFinding } from "./FinishFinding";
import { useFinishAccess, useFinishFindings } from "./finish-read";

const EMPTY_FINDINGS: readonly ui.BotFinishFinding[] = [];
const Context = createContext<readonly ui.BotFinishFinding[]>(EMPTY_FINDINGS);

export function ThreadFinishFindings({
  thread,
  children,
  live,
}: {
  thread: ui.Thread | undefined;
  children: ReactNode;
  live: boolean;
}) {
  const { botsEnabled } = useAppearance();
  const access = useFinishAccess(botsEnabled);

  const result = useFinishFindings(
    "project",
    thread?.projectId ?? "",
    botsEnabled && access.findings && live && !thread?.nodeId && !thread?.archivedAt,
  );

  const items = useMemo(() => {
    if (!result.items.length || !thread?.id) return EMPTY_FINDINGS;
    const matched = result.items.filter((f) => f.actorId === thread.id);

    return matched.length ? matched : EMPTY_FINDINGS;
  }, [result.items, thread?.id]);

  return <Context.Provider value={items}>{children}</Context.Provider>;
}

export function TurnFindings({ turnId }: { turnId: string }) {
  const items = useContext(Context);

  return (
    <>
      {items
        .filter((f) => f.sourceId === turnId)
        .map((f) => (
          <FinishFinding key={f.id} finding={f} />
        ))}
    </>
  );
}
