import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { create } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import { applyBotConversation, answerLiveBotApproval } from "@canopy/client-state/bot-snapshot";
import { botViewKey } from "@canopy/client-state/bot-cache";
import { useSession } from "./session";
import { useStream } from "./stream";
import { firstHistoryPage, useBotHistoryPage } from "./history-page";

const chatPage = { pageSize: 50, omitRoutineActivity: true, incremental: true };

/** Load disk before opening the watch. A ref keeps retries on the last atomically applied checkpoint. */
export function useBotSnapshot(id: string) {
  const { client, session, botCache, active } = useSession();
  const key = botViewKey("chat", id);
  const [snapshot, setSnapshot] = useState(() => botCache?.peek(key)?.conversation);
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const current = useRef(snapshot);
  const replacement = useRef(0);
  const live = useRef(false);
  const [loaded, setLoaded] = useState(false);
  const saving = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    void (botCache?.load(key) ?? Promise.resolve(undefined))
      .catch(() => undefined)
      .then((cached) => {
        if (cancelled) return;
        current.current = cached?.conversation ?? current.current;
        setSnapshot(current.current);

        if (current.current) setSeen((ids) => seenApprovals(ids, current.current));
        setLoaded(true);
      });

    return () => {
      cancelled = true;
      live.current = false;
    };
  }, [key, botCache]);

  const stream = useStream(
    client && loaded
      ? (signal) => {
          live.current = false;

          return client.api.watchBotConversation(
            { ...chatPage, botId: id, cursor: current.current?.cursor ?? "" },
            { signal },
          );
        }
      : null,
    (update: bots.BotConversation) => {
      const previousBot = current.current?.bot;

      if (!update.delta) replacement.current++;

      try {
        current.current = applyBotConversation(current.current, update);
      } catch {
        if (current.current) current.current = { ...current.current, cursor: "" };
        live.current = false;
        throw new Error("Bot resynchronization required");
      }

      if (previousBot && update.bot && previousBot.historyGeneration !== update.bot.historyGeneration) {
        // Retire the old on-disk tail even if the app closes before the next throttled save.
        void botCache?.delete(key).catch(() => {});
        void botCache?.save(create(bots.BotCachedViewSchema, { key, conversation: current.current })).catch(() => {});
      }

      live.current = true;
      setSnapshot(current.current);
      setSeen((ids) => seenApprovals(ids, current.current));
    },
    `bot:${session?.deviceId}:${id}`,
  );

  const history = useBotHistoryPage(id, {
    current,
    replacement,
    read: async (base, signal) => {
      if (!client) throw new Error("Gateway unavailable");

      return firstHistoryPage(
        (signal) =>
          client.api.watchBotConversation(
            { ...chatPage, botId: id, beforeSeq: base.historyBeforeSeq, cursor: base.cursor },
            { signal },
          ),
        signal,
      );
    },
    receive: (next) => {
      current.current = next;
      setSnapshot(next);
    },
    restart: () => {
      live.current = false;
      stream.retry();
    },
  });

  useEffect(() => {
    if (!snapshot || !botCache || saving.current) return;
    saving.current = setTimeout(() => {
      saving.current = undefined;

      if (current.current)
        void botCache.save(create(bots.BotCachedViewSchema, { key, conversation: current.current })).catch(() => {});
    }, 2000);
  }, [snapshot, botCache, key]);
  useEffect(() => {
    const save = () => {
      clearTimeout(saving.current);
      saving.current = undefined;

      if (current.current)
        void botCache?.save(create(bots.BotCachedViewSchema, { key, conversation: current.current })).catch(() => {});
    };

    if (!active) save();

    return save;
  }, [active, botCache, key]);

  const streamLiveRef = useRef(false);
  useLayoutEffect(() => {
    streamLiveRef.current = stream.connection === "live";
  }, [stream.connection]);

  const answer = useCallback(
    (request: bots.AnswerBotApprovalRequest) => {
      if (!client) return Promise.reject(new Error("This conversation is still syncing."));

      return answerLiveBotApproval(current.current, request, live.current && streamLiveRef.current, (r) =>
        client.api.answerBotApproval(r),
      );
    },
    [client],
  );

  return {
    snapshot,
    history,
    seen,
    stream,
    answer,
  };
}

function seenApprovals(ids: ReadonlySet<string>, snapshot: bots.BotConversation | undefined): ReadonlySet<string> {
  const approvals = snapshot?.approvals;

  if (!approvals?.length) return ids;
  let next: Set<string> | undefined;

  for (const approval of approvals) {
    if (approval.status === "pending" && !ids.has(approval.id)) {
      if (!next) next = new Set(ids);
      next.add(approval.id);
    }
  }

  return next ?? ids;
}
