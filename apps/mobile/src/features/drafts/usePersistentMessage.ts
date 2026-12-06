import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { useIsFocused } from "expo-router";
import { create } from "@bufbuild/protobuf";
import { ComposerSync } from "@canopy/client-state/composer-sync";
import { ui } from "@canopy/contracts";
import { composerTargetKey } from "@canopy/domain/composer-drafts";
import { useSession } from "../../state/session";
import { useMessageDraft } from "../composer/useMessageDraft";
import { MobileComposerState } from "./store";
import { ComposerLocalStore } from "@canopy/domain/composer-drafts";
import * as Crypto from "expo-crypto";

const empty = new ComposerLocalStore(
  () => {},
  () => Crypto.randomUUID(),
);

export function usePersistentDraft(target: ui.ComposerDraftTarget): MobileComposerState {
  const { drafts } = useSession();
  const key = composerTargetKey(target);

  return useMemo(
    () =>
      drafts?.get(target) ??
      new MobileComposerState(
        create(ui.LocalComposerDraftSchema, {
          draft: { id: Crypto.randomUUID(), target, content: { clientRequestId: Crypto.randomUUID() } },
        }),
        empty,
      ),
    [drafts, key],
  );
}

export function usePersistentMessage(targetOrState: ui.ComposerDraftTarget | MobileComposerState, visible = true) {
  const { drafts, client } = useSession();
  const focused = useIsFocused();
  const isState = targetOrState instanceof MobileComposerState;
  const key = isState ? "" : composerTargetKey(targetOrState);

  const state = useMemo(
    () =>
      isState
        ? targetOrState
        : (drafts?.get(targetOrState) ??
          new MobileComposerState(
            create(ui.LocalComposerDraftSchema, {
              draft: {
                id: Crypto.randomUUID(),
                target: targetOrState,
                content: { clientRequestId: Crypto.randomUUID() },
              },
            }),
            empty,
          )),
    [isState, targetOrState, drafts, key],
  );

  useSyncExternalStore(state.subscribe, state.snapshot);
  useEffect(() => {
    if (client && focused && visible) void state.reconcile(client.api);
  }, [state, client, focused, visible]);

  const message = useMessageDraft({
    value: state.value,
    files: state.files,
    onChange: state.persist,
    keepAlive: true,
    persistent: state,
  });

  const saveRef = useRef<() => void>(() => {});
  const activeRef = useRef(focused && visible);

  useEffect(() => {
    const sync = new ComposerSync(async () => {
      if (client) await state.publish(client.api);
    });

    // Track state.version instead of serializing protobuf JSON on every keystroke; publish() deduplicates content.
    const update = () => sync.update(String(state.version));
    update();
    const stop = state.subscribe(update);
    state.flush = () => {
      void sync.flush();
    };

    const save = () => {
      state.persist();
      void drafts?.flush();

      void sync.flush();
    };

    saveRef.current = save;

    const listener = AppState.addEventListener("change", (next) => {
      if (next === "background") save();
    });

    return () => {
      listener.remove();
      stop();
      state.flush = undefined;
      saveRef.current = () => {};

      save();
      sync.cancel();
    };
  }, [state, client, drafts]);

  useEffect(() => {
    const isActive = focused && visible;

    if (activeRef.current && !isActive) saveRef.current();
    activeRef.current = isActive;
  }, [focused, visible]);

  return { ...message, persistent: state };
}
