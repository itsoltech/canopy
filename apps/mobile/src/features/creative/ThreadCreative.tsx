import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Keyboard } from "react-native";
import type { ui } from "@canopy/contracts";
import { showTimeline, timelineViewOf } from "@canopy/domain/timeline-view";
import type { Workspace } from "@canopy/domain/workspace";
import { ThreadWorkspace } from "../models3d/ThreadModels";
import { QuoteEditor } from "../quotes/QuoteEditor";
import { CreativeViewer } from "./CreativeViewer";
import { Creative, type Entry } from "./TimelineActions";

const validated = new WeakMap<ui.TimelineItem, Entry | undefined>();

function requests(snapshot?: ui.ThreadSnapshot) {
  const hidden = new Set(snapshot?.turns.filter((turn) => turn.withdrawn || turn.rewindId).map((turn) => turn.id));
  const result = new Map<string, Entry>();
  let latest: Entry | undefined;

  for (const entry of snapshot?.items ?? []) {
    const item = entry.item;

    if (
      item?.content.case !== "agentBusCall" ||
      item.content.value.toolName !== showTimeline.name ||
      entry.inherited ||
      hidden.has(entry.turnId)
    )
      continue;

    if (!validated.has(entry)) {
      const view = timelineViewOf(item);
      validated.set(entry, view && { view, id: item.itemId });
    }

    const request = validated.get(entry);

    if (!request) continue;
    result.set(item.itemId, request);
    latest = request;
  }

  return { requests: result, latest };
}

function useRequests(snapshot?: ui.ThreadSnapshot) {
  const next = useMemo(() => requests(snapshot), [snapshot]);
  const [history, setHistory] = useState(next);

  if (
    next !== history &&
    (history.latest !== next.latest ||
      history.requests.size !== next.requests.size ||
      [...next.requests].some(([key, value]) => history.requests.get(key) !== value))
  )
    setHistory(next);

  return history;
}

interface Props {
  workspace: Workspace;
  snapshot: ui.ThreadSnapshot | undefined;
  onQuote: ((quote: ui.Quote) => void) | undefined;
  children: ReactNode;
}

/** Keep the player outside the virtualized conversation. Replaying a transcript never opens it. */
export function ThreadCreative({ workspace, snapshot, onQuote, children }: Props) {
  const history = useRequests(snapshot);
  const [selected, setSelected] = useState<Entry>();
  const [following, setFollowing] = useState(false);
  const [quote, setQuote] = useState<ui.Quote>();
  const current = following ? history.latest : selected?.id ? history.requests.get(selected.id) : selected;

  const close = useCallback(() => {
    setSelected(undefined);
    setFollowing(false);
    setQuote(undefined);
  }, []);

  const actions = useMemo(
    () => ({
      ...history,
      open(item: Entry) {
        Keyboard.dismiss();
        setFollowing(false);
        setSelected(item);
      },
    }),
    [history],
  );

  if (selected && !current) close();

  useEffect(
    () =>
      workspace.store.watchFiles((change) => {
        if (!change || (change.threadId === workspace.threadId && (change.checkoutChanged || change.revoked))) close();
      }),
    [workspace, close],
  );

  function save(citation: ui.Quote) {
    if (!onQuote) return;
    workspace.select("thread");
    onQuote(citation);
    close();
  }

  return (
    <ThreadWorkspace workspace={workspace} snapshot={snapshot}>
      <Creative.Provider value={actions}>
        {children}
        {current && (
          <CreativeViewer
            threadId={workspace.threadId}
            command={current.view}
            following={following}
            onFollow={
              history.latest
                ? (enabled) => {
                    if (!enabled) setSelected(current);
                    setFollowing(enabled);
                  }
                : undefined
            }
            onClose={close}
            onCite={onQuote ? setQuote : undefined}
          >
            {quote && onQuote && <QuoteEditor quote={quote} onSave={save} onClose={() => setQuote(undefined)} />}
          </CreativeViewer>
        )}
      </Creative.Provider>
    </ThreadWorkspace>
  );
}
