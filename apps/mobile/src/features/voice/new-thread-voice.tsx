import { useCallback, useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { useFocusEffect } from "expo-router";
import { AppState } from "react-native";
import { useVisibility } from "../../ui/viewport";
import { Button } from "../../ui/components";
import type { MobileThreadCreations, ThreadCreation } from "../new-thread/thread-creations";
import type { MessageDraft } from "../composer/useMessageDraft";

export function emptyVoiceDraft(message: MessageDraft) {
  const { text, mentions, quotes } = message.value;

  return !text.trim() && !mentions.length && !quotes?.length && !message.files.files.length;
}

// Keep intent on the exact in-memory creation. Neither restored jobs nor retried deliveries inherit it.
const intents = new WeakMap<ThreadCreation, VoiceIntent>();

export function requestVoice(job: ThreadCreation, creations: MobileThreadCreations) {
  if (AppState.currentState !== "active" || job.done || job.uncertain || job.error) return;
  const intent = new VoiceIntent(job, creations);
  intents.set(job, intent);

  return intent.cancel;
}

class VoiceIntent {
  opening = false;
  readonly #controller = new AbortController();
  readonly #deadline = Date.now() + 45_000;

  constructor(job: ThreadCreation, creations: MobileThreadCreations) {
    const timeout = setTimeout(this.cancel, 45_000);

    const listener = AppState.addEventListener("change", (state) => {
      if (state !== "active") this.cancel();
    });

    const unsubscribe = creations.subscribe(() => {
      if (job.error || job.uncertain || creations.get(job.id) !== job) this.cancel();
    });

    this.#controller.signal.addEventListener("abort", () => {
      intents.delete(job);
      clearTimeout(timeout);
      listener.remove();
      unsubscribe();
    });
  }

  cancel = () => this.#controller.abort();
  snapshot = () => !this.#controller.signal.aborted;
  subscribe = (changed: () => void) => {
    this.#controller.signal.addEventListener("abort", changed);

    return () => this.#controller.signal.removeEventListener("abort", changed);
  };

  take() {
    const ready = this.snapshot() && this.opening && Date.now() < this.#deadline && AppState.currentState === "active";
    this.cancel();

    return ready;
  }
}

const idle = () => false;
const subscribeIdle = () => () => {};

export function useVoiceIntent(job: ThreadCreation | undefined, preparing = false) {
  const intent = job && intents.get(job);
  const pending = useSyncExternalStore(intent?.subscribe ?? subscribeIdle, intent?.snapshot ?? idle);
  const visible = useVisibility();

  // A file tab covers the composer without navigating away from the thread route.
  useLayoutEffect(() => {
    if (!preparing && visible && intent) return intent.cancel;
  }, [intent, preparing, visible]);

  useFocusEffect(
    useCallback(
      () => () => {
        if (intent && !(preparing && intent.opening)) intent.cancel();
      },
      [intent, preparing],
    ),
  );

  return pending ? intent : undefined;
}

export function openVoiceThread(job?: ThreadCreation) {
  const intent = job && intents.get(job);

  if (intent) intent.opening = true;
}

export function PendingVoice({
  intent,
  ready = false,
  cancel = false,
  start,
}: {
  intent: VoiceIntent;
  ready?: boolean;
  cancel?: boolean;
  start?: () => void;
}) {
  useEffect(() => {
    if (cancel) intent.cancel();
    else if (ready && start && intent.take()) start();
  }, [intent, ready, cancel, start]);

  return <Button title="Cancel voice mode" size="sm" reserveTouchTarget onPress={intent.cancel} />;
}
