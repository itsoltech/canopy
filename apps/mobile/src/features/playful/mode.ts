import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { PlayfulMode, lineOnChange, type Line, type LineContext, type ThreadQuote } from "@canopy/client-state/playful";

// Timeline cells subscribe only to this preference, never to the full device or thread state.
export const PlayfulContext = createContext(new PlayfulMode(() => "off"));

export function usePlayful() {
  return useContext(PlayfulContext);
}

export function useBriefLine(context: LineContext, due?: number) {
  const mode = usePlayful();
  const kind = mode.enabled ? context : undefined;
  const previous = useRef<LineContext>(undefined);
  const [shown, setShown] = useState<{ kind: Line; text: string }>();

  useEffect(() => {
    const line = lineOnChange(previous.current, kind);
    previous.current = kind;

    if (!line) return;

    let timer = setTimeout(
      () => {
        if (AppState.currentState !== "active") return;
        const text = mode.line(line);

        if (!text) return;
        setShown({ kind: line, text });
        timer = setTimeout(() => setShown(undefined), 8000);
      },
      Math.max(0, (due ?? 0) - Date.now()),
    );

    return () => {
      clearTimeout(timer);
      setShown(undefined);
    };
  }, [mode, kind, due]);

  return mode.enabled && shown?.kind === kind ? shown?.text : undefined;
}

const listeners = new Set<() => void>();
let notice: ThreadQuote | undefined;
let timer: ReturnType<typeof setTimeout>;

function subscribe(listener: () => void) {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

function update(next: typeof notice) {
  notice = next;

  for (const listener of listeners) listener();
}

export function showAside(threadId: string, kind: ThreadQuote["kind"], text: string | undefined) {
  if (!text) return;
  clearTimeout(timer);
  update({ threadId, kind, text });
  timer = setTimeout(() => update(undefined), 5000);
}

export function useThreadAside(threadId: string | undefined) {
  const mode = usePlayful();

  return useSyncExternalStore(subscribe, () => (mode.enabled && notice?.threadId === threadId ? notice : undefined));
}
