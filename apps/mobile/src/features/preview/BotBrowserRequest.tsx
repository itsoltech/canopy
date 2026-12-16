import { useEffect, useRef, useState } from "react";
import { useIsFocused } from "expo-router";
import type { ui } from "@canopy/contracts";
import { Button, Notice } from "../../ui/components";
import { useSharedQuery } from "../../state/queries";
import { useOverviewThread } from "../../state/overview-threads";
import { useSession } from "../../state/session";
import { firstHistoryPage } from "../../state/history-page";
import { browserQuestion, mobileQuestions } from "../../api/questions";
import { useInteractionAnswer } from "../threads/useInteractionAnswer";
import { localBrowserId } from "./BrowserControl";
import { BrowserRequest } from "./BrowserRequest";

interface Props {
  threadId: string;
  handoffId: string;
  purpose: string;
  disabled: boolean;
}

// One pending handoff per thread. Cards from the same thread share a single requests-only read.
export function BotBrowserRequest({ threadId, handoffId, purpose, disabled }: Props) {
  const { client, active, online, queries } = useSession();
  const focused = useIsFocused();
  const thread = useOverviewThread(threadId);
  const local = !thread?.nodeId && localBrowserId(threadId) && localBrowserId(handoffId);
  const enabled = !!client && active && online && focused && local && !disabled;

  // Refresh from the thread when the overview sees another client settle a request.
  const key =
    "BrowserQuestion:" +
    JSON.stringify([threadId, thread?.hasPendingRequests, thread?.noticeInteractionId, thread?.noticeInteractionCount]);

  const read = useSharedQuery(
    key,
    async (signal) => {
      const { change, syncing } = await firstHistoryPage(
        (abort) =>
          client!.api.watchThread({ threadId, requestsOnly: true, pageSize: 1 }, { signal: abort, timeoutMs: 10000 }),
        signal,
      );

      if (syncing || change.case !== "snapshot" || change.value.thread) throw new Error("Missing browser request");

      return (
        change.value.interactions.find(
          (row) =>
            row.threadId === threadId &&
            row.status === "pending" &&
            row.asynchronous &&
            row.routedTo === "human" &&
            row.toolName === "ask_user" &&
            browserQuestion(row),
        ) ?? null
      );
    },
    enabled,
    0,
  );

  if (!local) return <Notice>Open the request on the computer that runs this thread.</Notice>;

  if (!enabled) return <Notice>Reconnect to Canopy to check this request.</Notice>;

  if (read.error)
    return (
      <>
        <Notice error>Canopy couldn’t check the browser request. Check the connection.</Notice>
        <Button title="Retry" onPress={() => void read.reload().catch(() => {})} />
      </>
    );

  if (!read.loaded) return <Notice>Checking browser request…</Notice>;

  if (read.data?.requestId !== handoffId)
    return (
      <>
        <Notice>{purpose}</Notice>
        <Notice>Request closed</Notice>
      </>
    );

  return (
    <Pending
      interaction={read.data}
      disabled={read.loading || read.stale}
      recheck={async () => {
        await read.reload();

        return queries.snapshot<ui.Interaction | null>(key).data?.requestId === handoffId;
      }}
      onSettled={() => queries.invalidate(key)}
    />
  );
}

function Pending({
  interaction,
  disabled,
  recheck,
  onSettled,
}: {
  interaction: ui.Interaction;
  disabled: boolean;
  recheck: () => Promise<boolean>;
  onSettled: () => void;
}) {
  const answer = useInteractionAnswer(interaction);
  const [checking, setChecking] = useState(false);
  const lifetime = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;

    return () => controller.abort();
  }, []);

  const { requestId, threadId } = interaction;

  async function check() {
    const signal = lifetime.current?.signal;

    if (!signal || signal.aborted) return false;
    setChecking(true);

    try {
      return (await recheck()) && !signal.aborted;
    } catch {
      return false;
    } finally {
      setChecking(false);
    }
  }

  async function dismiss() {
    await answer.respond({ cancelled: true });
    onSettled();
  }

  return (
    <>
      <BrowserRequest
        threadId={threadId}
        handoffId={requestId}
        purpose={mobileQuestions(interaction)[0]?.question || "Browser control"}
        disabled={disabled || checking || answer.disabled}
        onDismiss={() => void dismiss()}
        verify={check}
        onSettled={onSettled}
      />
      {!!answer.error && <Notice error>{answer.error}</Notice>}
    </>
  );
}
