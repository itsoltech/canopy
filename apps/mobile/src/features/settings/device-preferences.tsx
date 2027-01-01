import { PlayfulContext } from "../playful/mode";
import { PlayfulMode, playfulPreference } from "@canopy/client-state/playful";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import * as SecureStore from "expo-secure-store";
import { DeviceViewPreferences, deviceViewDefaults, type DeviceViewValues } from "@canopy/client-state/device-view";
import type { ThreadScrollPosition } from "@canopy/client-state/thread-scroll";
import { codexVoices } from "@canopy/domain/codex-voices";
import { mobileFontFamilies } from "./mobile-fonts";
import { useSession } from "../../state/session";
import { loadDeviceView, saveDeviceView } from "../../storage/device-view";
import { useDeviceAppearance } from "./use-device-appearance";

// Device preferences never enter account settings or overwrite another client's choices.
export const deviceChoices = {
  codexVoice: ["default", ...codexVoices],
  attachmentMarkdown: ["rendered", "source"],
  inAppNotifications: ["on", "off"],
  timeFormat: ["system", "12h", "24h"],
  contrast: ["standard", "strong", "maximum"],
  animatedMascots: ["on", "off"],
  playfulMode: playfulPreference.choices,
  effortDisplay: ["name", "bars"],
  contextDisplay: ["off", "circle", "text", "bar", "percentage"],
  interfaceFont: ["canopy", "system", "serif"],
  interfaceSize: ["12", "14", "16", "18"],
  monoFont: ["system", "menlo", "consolas"],
  monoSize: ["12", "13", "14", "16"],
  wrapCode: ["off", "on"],
  wrapDiffs: ["auto", "off", "on"],
  diffLayout: ["stacked", "split"],
  hideWhitespace: ["off", "on"],
  diffFileState: ["expanded", "collapsed"],
  diffColors: ["red-green", "blue-orange"],
  showFinishedSubagents: ["off", "on"],
  subagentsExpanded: ["off", "on"],
  finishedSubagentsExpanded: ["off", "on"],
} as const;

export type DeviceKey = keyof typeof deviceChoices;

export const deviceDefaults: Record<DeviceKey, string> = {
  codexVoice: "default",
  attachmentMarkdown: "rendered",
  inAppNotifications: "on",
  timeFormat: "system",
  contrast: "standard",
  animatedMascots: "on",
  playfulMode: playfulPreference.defaultValue,
  effortDisplay: "name",
  contextDisplay: "off",
  interfaceFont: "canopy",
  interfaceSize: "14",
  monoFont: "system",
  monoSize: "13",
  wrapCode: "off",
  wrapDiffs: "auto",
  diffLayout: "stacked",
  hideWhitespace: "off",
  diffFileState: "expanded",
  diffColors: "red-green",
  showFinishedSubagents: "off",
  subagentsExpanded: "off",
  finishedSubagentsExpanded: "off",
};

export const appearanceDeviceKeys: DeviceKey[] = [
  "contrast",
  "animatedMascots",
  "playfulMode",
  "effortDisplay",
  "contextDisplay",
  "interfaceFont",
  "interfaceSize",
  "monoFont",
  "monoSize",
  "wrapCode",
  "wrapDiffs",
];

export const diffDeviceKeys: DeviceKey[] = ["diffLayout", "hideWhitespace", "diffFileState", "diffColors"];
const storageKey = "canopy.settings.preferences.v1";

function deviceViewStore(scope: string, changed: (values: DeviceViewValues) => void, failed: (error: string) => void) {
  let writes = Promise.resolve();
  let scrollTimer: ReturnType<typeof setTimeout> | undefined;
  let dirtyScroll = false;

  const enqueue = (raw: string) => {
    clearTimeout(scrollTimer);
    scrollTimer = undefined;
    dirtyScroll = false;
    writes = writes
      .catch(() => {})
      .then(() => saveDeviceView(scope, raw))
      .then(() => failed(""))
      .catch(() => failed("Could not save device preferences. Choose the setting again to retry."));
  };

  const store = new DeviceViewPreferences(changed, enqueue);

  return {
    store,
    scheduleScrollSave() {
      dirtyScroll = true;
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        if (dirtyScroll) enqueue(store.serialize());
      }, 500);
    },
    flushScrollSave() {
      if (dirtyScroll) enqueue(store.serialize());
    },
  };
}

function useDeviceView(scope: string) {
  const [view, setView] = useState({ ...deviceViewDefaults });
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const loadedRef = useRef(false);
  const [controller] = useState(() => deviceViewStore(scope, setView, setError));
  const { store } = controller;

  useEffect(() => {
    let active = true;
    void loadDeviceView(scope)
      .then((raw) => {
        if (active) store.load(raw);
      })
      .catch(() => {
        if (active) setError("Could not load device preferences. Restore device defaults to retry.");
      })
      .finally(() => {
        if (active) {
          loadedRef.current = true;
          setLoaded(true);
        }
      });

    return () => {
      active = false;
      controller.flushScrollSave();
    };
  }, [controller, store, scope]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") controller.flushScrollSave();
    });

    return () => subscription.remove();
  }, [controller]);

  const initializeView = useCallback(
    (legacy: Partial<DeviceViewValues>) => {
      if (loadedRef.current) store.initialize(legacy);
    },
    [store],
  );

  const setViewValues = useCallback(
    (change: Partial<DeviceViewValues>) => {
      if (loadedRef.current) store.set(change);
    },
    [store],
  );

  const dismissGoal = useCallback(
    (goalId: string) => {
      if (loadedRef.current) store.dismissGoal(goalId);
    },
    [store],
  );

  const readThreadScroll = useCallback(
    (threadId: string) => store.values.threadScroll.find((entry) => entry.threadId === threadId)?.position,
    [store],
  );

  const saveThreadScroll = useCallback(
    (threadId: string, position: ThreadScrollPosition) => {
      if (loadedRef.current && store.saveThreadScroll(threadId, position, false)) controller.scheduleScrollSave();
    },
    [controller, store],
  );

  return useMemo(
    () => ({
      view,
      viewLoaded: loaded,
      viewError: error,
      initializeView,
      setView: setViewValues,
      dismissGoal,
      readThreadScroll,
      saveThreadScroll,
    }),
    [view, loaded, error, initializeView, setViewValues, dismissGoal, readThreadScroll, saveThreadScroll],
  );
}

const isKey = (key: string): key is DeviceKey => Object.hasOwn(deviceChoices, key);

function validChoice(key: DeviceKey, value: string): boolean {
  if (key === "interfaceFont" || key === "monoFont") {
    const local = mobileFontFamilies.find((font) => value === `local:${font.family}`);

    if (local && (key !== "monoFont" || local.mono)) return true;
  }

  return deviceChoices[key].some((option) => option === value);
}

function isSavedPreferences(value: unknown): value is Partial<Record<DeviceKey, string>> {
  return (
    !!value &&
    typeof value === "object" &&
    Object.entries(value).every(
      ([key, choice]) =>
        isKey(key) &&
        (deviceChoices[key].some((option) => option === choice) ||
          ((key === "interfaceFont" || key === "monoFont") &&
            mobileFontFamilies.some((font) => choice === `local:${font.family}` && (key !== "monoFont" || font.mono)))),
    )
  );
}

function readPreferences(raw: string | null): Record<DeviceKey, string> {
  const result = { ...deviceDefaults };

  if (!raw) return result;
  const entries: unknown = JSON.parse(raw);

  if (!isSavedPreferences(entries)) return result;

  for (const [key, value] of Object.entries(entries)) {
    if (isKey(key) && value !== undefined && validChoice(key, value)) result[key] = value;
  }

  return result;
}

// The provider remounts on pairing changes. Never carry consent in global device defaults.
const voiceConsentVersion = "codex-voice-v1";

function useVoiceConsent() {
  const { session, rememberVoiceConsent } = useSession();
  const deviceId = session?.deviceId;
  const [granted, setGranted] = useState(session?.voiceConsentVersion === voiceConsentVersion);

  const change = useCallback(
    async (allow: boolean) => {
      if (!deviceId) throw new Error("Missing pairing");
      await rememberVoiceConsent(deviceId, allow ? voiceConsentVersion : undefined);
      setGranted(allow);
    },
    [deviceId, rememberVoiceConsent],
  );

  return useMemo(() => ({ granted, change }), [granted, change]);
}

function useDeviceState(scope: string, appearance: ReturnType<typeof useDeviceAppearance>) {
  const voiceConsent = useVoiceConsent();
  const view = useDeviceView(scope);
  const [values, setValues] = useState({ ...deviceDefaults });
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const writes = useRef(Promise.resolve());
  const current = useRef(values);
  const loadedRef = useRef(false);

  useEffect(() => {
    let active = true;
    void SecureStore.getItemAsync(storageKey)
      .then((raw) => {
        if (active) {
          current.current = readPreferences(raw);
          setValues(current.current);
        }
      })
      .catch(() => {
        if (active) setError("Could not load device preferences. Restore device defaults to retry.");
      })
      .finally(() => {
        if (active) {
          loadedRef.current = true;
          setLoaded(true);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const save = useCallback((next: Record<DeviceKey, string>) => {
    current.current = next;
    setValues(next);
    writes.current = writes.current
      .catch(() => {})
      .then(async () => {
        try {
          await SecureStore.setItemAsync(storageKey, JSON.stringify(next));
          setError("");
        } catch {
          setError("Could not save device preferences. Choose the setting again to retry.");
        }
      });
  }, []);

  const set = useCallback(
    (key: DeviceKey, value: string) => {
      if (loadedRef.current && validChoice(key, value)) save({ ...current.current, [key]: value });
    },
    [save],
  );

  const reset = useCallback(
    (keys: readonly DeviceKey[]) => {
      if (!loadedRef.current) return;
      const next = { ...current.current };

      for (const key of keys) next[key] = deviceDefaults[key];
      save(next);
    },
    [save],
  );

  return useMemo(
    () => ({
      ...view,
      voiceConsent,
      appearance,
      values,
      loaded,
      error: error || view.viewError,
      set,
      reset,
    }),
    [view, voiceConsent, appearance, values, loaded, error, set, reset],
  );
}

const Context = createContext<ReturnType<typeof useDeviceState> | null>(null);

export function DevicePreferencesProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();
  // Appearance follows the installation when the pairing changes.
  const appearance = useDeviceAppearance();
  const scope = session ? `${session.fingerprint}.${session.deviceId}` : "unpaired";

  return (
    <DevicePreferencesSession key={scope} scope={scope} appearance={appearance}>
      {children}
    </DevicePreferencesSession>
  );
}

function DevicePreferencesSession({
  children,
  scope,
  appearance,
}: {
  children: ReactNode;
  scope: string;
  appearance: ReturnType<typeof useDeviceAppearance>;
}) {
  const device = useDeviceState(scope, appearance);
  const [playful] = useState(() => new PlayfulMode(() => "on"));
  const [off] = useState(() => new PlayfulMode(() => "off"));

  return (
    <Context.Provider value={device}>
      <PlayfulContext.Provider value={device.loaded && device.values.playfulMode === "on" ? playful : off}>
        {children}
      </PlayfulContext.Provider>
    </Context.Provider>
  );
}

export function useDevicePreferences() {
  const state = useContext(Context);

  if (!state) throw new Error("Missing DevicePreferencesProvider");

  return state;
}
