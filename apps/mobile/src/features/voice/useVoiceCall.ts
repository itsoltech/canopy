import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { Provider, type ui } from "@canopy/contracts";
import { codexVoice, supportsCodexVoiceSelection } from "@canopy/domain/codex-voices";
import { useSession } from "../../state/session";
import { useVisibility } from "../../ui/viewport";
import { useDevicePreferences } from "../settings/device-preferences";
import { VoiceCall, type VoiceState } from "./voice-call";

export function canChooseVoice(worker?: ui.Worker, profileId?: string) {
  const instance = worker?.providerInstances.find(
    (entry) => entry.harness === Provider.CODEX && entry.id === (profileId || "native"),
  );

  return supportsCodexVoiceSelection(instance?.status?.version ?? "");
}

const idle: VoiceState = { phase: "idle" };

export function useVoiceCall(kind: "thread" | "bot", id: string | undefined) {
  const { client, online } = useSession();
  const api = client?.api;
  const visible = useVisibility();
  const device = useDevicePreferences();
  const [state, setState] = useState<VoiceState>(idle);
  const call = useRef<VoiceCall | undefined>(undefined);

  const close = useCallback(() => {
    call.current?.end();
    setState(idle);
  }, []);

  useFocusEffect(useCallback(() => close, [close]));
  useLayoutEffect(() => close, [id, api, visible, close, device.voiceConsent.granted]);

  function start(selectable: boolean) {
    if (!id || !api || !visible || !online || call.current || !device.voiceConsent.granted) return;
    const target = kind === "bot" ? { botId: id } : { threadId: id };

    const next = new VoiceCall((update) => {
      if (update.phase === "idle") call.current = undefined;
      setState(update);
    });

    call.current = next;
    const muted = state.phase === "idle" && state.retry?.muted;
    void next.start(api, target, selectable ? codexVoice(device.values.codexVoice) : undefined, muted);
  }

  return {
    state,
    active: state.phase !== "idle",
    ready: Boolean(id && api && online && visible && device.loaded),
    start,
    close,
    toggleMute: () => call.current?.toggleMute(),
    setSpeaker: (enabled: boolean) => void call.current?.setSpeaker(enabled),
  };
}

export type VoiceSession = ReturnType<typeof useVoiceCall>;
