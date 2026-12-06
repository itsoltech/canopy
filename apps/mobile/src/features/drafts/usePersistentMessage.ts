import { useEffect, useMemo, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { useIsFocused } from "expo-router";
import { create, toJsonString } from "@bufbuild/protobuf";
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

  useEffect(() => {
    const sync = new ComposerSync(async () => {
      if (client) await state.publish(client.api);
    });

    const update = () => sync.update(toJsonString(ui.ComposerDraftContentSchema, state.content()));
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

    if (!focused || !visible) save();

    const listener = AppState.addEventListener("change", (next) => {
      if (next !== "active") save();
    });

    return () => {
      listener.remove();
      stop();
      state.flush = undefined;
      save();
      sync.cancel();
    };
  }, [state, client, focused, visible, drafts]);

  return { ...message, persistent: state };
}
