import { useEffect, useRef, useState, type RefObject } from "react";
import * as Crypto from "expo-crypto";
import { ConnectError } from "@connectrpc/connect";
import type { ui } from "@canopy/contracts";
import { useSession } from "../../state/session";
import type { MessageDraft } from "../composer/useMessageDraft";
import type { MobileComposerState } from "../drafts/store";
import { showAside, usePlayful } from "../playful/mode";
import { rewindDraft } from "./rewind-draft";
import type { ThreadComposerBridge } from "./ThreadComposerDock";

type Intent =
  | { action: "rewind"; turnId: string; clientRequestId: string; restoreFiles: boolean; stopRunning: boolean }
  | { action: "read" | "restore"; rewindId: string };

function validateRewindResult(result: Awaited<ReturnType<typeof resolveRewind>>) {
  if (["pending", "restoring"].includes(result.status))
    throw new Error("The agent is still editing this thread. Retry to check its progress.");

  if (result.error || result.status === "failed")
    return result.error || "Could not edit this thread. Choose the message again.";

  return "";
}

function useRewindSession(
  id: string,
  draft: MobileComposerState,
  bridge: RefObject<ThreadComposerBridge | null>,
  sending: boolean,
  onReady: () => void,
) {
  const { client } = useSession();
  const mode = usePlayful();
  const [selected, setSelected] = useState<ui.Turn>();
  const [preview, setPreview] = useState<ui.ThreadRewindPreview>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [canRetry, setCanRetry] = useState(false);
  const [saved, setSaved] = useState<ReturnType<MessageDraft["snapshot"]>[]>([]);
  const pending = useRef<Intent | undefined>(undefined);
  const lock = useRef(false);
  const generation = useRef(0);
  const lifetime = useRef(new AbortController());

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;

    return () => controller.abort();
  }, [id]);

  const isLocked = () => {
    const message = bridge.current?.message;

    return !client || !message || sending || draft.locked || Boolean(message.files.blocker) || lock.current;
  };

  async function open(turn: ui.Turn) {
    if (isLocked()) {
      setError("Finish sending or uploading files before editing this message.");

      return;
    }

    const current = ++generation.current;
    const signal = lifetime.current.signal;
    setSelected(turn);
    setPreview(undefined);
    setError("");
    setCanRetry(false);
    setChecking(true);

    try {
      const value = await client!.api.prepareThreadRewind(
        { threadId: id, turnId: turn.id },
        { timeoutMs: 35_000, signal },
      );

      if (generation.current === current && !signal.aborted) setPreview(value);
    } catch (cause) {
      if (generation.current === current && !signal.aborted) {
        setError(ConnectError.from(cause).rawMessage);
        setCanRetry(true);
      }
    } finally {
      if (generation.current === current && !signal.aborted) setChecking(false);
    }
  }

  async function run(intent: Intent) {
    if (isLocked()) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setCanRetry(true);
    pending.current = intent;
    const signal = lifetime.current.signal;

    try {
      const result = await resolveRewind(client!.api, id, intent, signal, (rewindId) => {
        pending.current = { action: "read", rewindId };
      });

      if (signal.aborted) return;
      const failure = validateRewindResult(result);

      if (failure) {
        pending.current = undefined;
        setCanRetry(false);
        throw new Error(failure);
      }

      const activeMessage = result.status === "completed" && result.draft ? bridge.current?.message : undefined;

      if (activeMessage && result.draft) {
        const before = activeMessage.snapshot();
        activeMessage.restore(rewindDraft(result.draft));

        if (before.value.text || before.files.length || before.value.quotes?.length)
          setSaved((all) => [...all, before]);
        onReady();
      }

      pending.current = undefined;
      setCanRetry(false);
      setSelected(undefined);

      if (intent.action === "rewind" && result.status === "completed")
        showAside(id, "rewind", mode.rewound(result.rewindId));

      if (intent.action === "restore" && result.status === "restored" && intent.rewindId === result.rewindId)
        showAside(id, "restore", mode.restored(result.rewindId));
    } catch (cause) {
      if (!signal.aborted)
        setError(cause instanceof Error ? cause.message : "Could not reach the agent. Retry to check the result.");
    } finally {
      lock.current = false;

      if (!signal.aborted) setBusy(false);
    }
  }

  return {
    selected,
    setSelected,
    preview,
    error,
    busy,
    checking,
    canRetry,
    saved,
    setSaved,
    pending,
    generation,
    isLocked,
    open,
    run,
  };
}

/** Retries retain the original intent and recover the durable result instead of rewinding twice. */
export function useThreadRewind(
  id: string,
  draft: MobileComposerState,
  bridge: RefObject<ThreadComposerBridge | null>,
  sending: boolean,
  onReady: () => void,
) {
  const s = useRewindSession(id, draft, bridge, sending, onReady);

  return {
    selected: s.selected,
    preview: s.preview,
    error: s.error,
    busy: s.busy,
    checking: s.checking,
    canRetry: s.canRetry,
    saved: s.saved.length,
    open: (turn: ui.Turn) => void s.open(turn),
    close: () => {
      s.generation.current++;
      s.setSelected(undefined);
    },
    edit: (restoreFiles: boolean) =>
      s.selected &&
      s.preview &&
      void s.run({
        action: "rewind",
        turnId: s.selected.id,
        restoreFiles,
        stopRunning: s.preview.running,
        clientRequestId: Crypto.randomUUID(),
      }),
    restore: (rewindId: string) => void s.run({ action: "restore", rewindId }),
    recover: (rewindId: string) => void s.run({ action: "read", rewindId }),
    retry: () => (s.pending.current ? void s.run(s.pending.current) : s.selected && void s.open(s.selected)),
    swap: () => {
      const first = s.saved[0];
      const message = bridge.current?.message;

      if (!first || !message || s.isLocked()) return;
      const current = message.snapshot();
      message.restore(first);
      s.setSaved([...s.saved.slice(1), current]);
      onReady();
    },
  };
}

/** Poll the durable operation; losing the response must not create a second rewind. */
async function resolveRewind(
  api: NonNullable<ReturnType<typeof useSession>["client"]>["api"],
  threadId: string,
  intent: Intent,
  signal: AbortSignal,
  started: (rewindId: string) => void,
) {
  const options = { timeoutMs: 35_000, signal };

  let result =
    intent.action === "rewind"
      ? await api.rewindThread({ threadId, ...intent }, options)
      : intent.action === "restore"
        ? await api.restoreThreadRewind({ threadId, rewindId: intent.rewindId }, options)
        : await api.getThreadRewind({ threadId, rewindId: intent.rewindId }, options);

  if (signal.aborted) return result;
  started(result.rewindId);

  for (let attempt = 0; ["pending", "restoring"].includes(result.status) && attempt < 60; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));

    if (signal.aborted) break;
    result = await api.getThreadRewind({ threadId, rewindId: result.rewindId }, options);
  }

  return result;
}
