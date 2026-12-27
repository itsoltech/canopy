import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Platform,
  type NativeTouchEvent,
  type GestureResponderEvent,
  type TextInputProps,
  type TextInputSelectionChangeEvent,
} from "react-native";
import {
  useFocusedInputHandler,
  type FocusedInputSelectionChangedEvent as Caret,
} from "react-native-keyboard-controller";
import { useSharedValue, type SharedValue } from "react-native-reanimated";
import { previewShortcuts } from "@canopy/client-state/playful";
import { rangesOf } from "@canopy/client-state/message-ranges";
import { promptShortcuts, type PromptShortcut } from "@canopy/domain/playful-prompts";
import { motion, useReducedMotion } from "../../ui/motion";
import { useColors } from "../../ui/theme";
import { trimValue, type MessageValue } from "../composer/message-value";
import { promptRenderer } from "./prompt-renderer";
import { PromptHint, instructionLabel } from "./PromptHint";

type Selection = TextInputSelectionChangeEvent["nativeEvent"];

const ios = Platform.OS === "ios";

/** Match the submitted text, then restore the leading whitespace that is still in the editor. */
function draftShortcuts(value: MessageValue) {
  const lead = value.text.length - value.text.trimStart().length;
  const trimmed = value.text.trim() === value.text ? value : trimValue(value);
  const shortcuts = previewShortcuts(promptShortcuts(trimmed.text, rangesOf(trimmed)));

  return lead ? shortcuts.map((match) => ({ ...match, start: match.start + lead, end: match.end + lead })) : shortcuts;
}

/** The native input owns hit testing, selection and the IME. Observe its caret without re-rendering on every move. */
function CaretObserver({ caret }: { caret: SharedValue<Caret | null> }) {
  useFocusedInputHandler(
    {
      onSelectionChange: ({ target, selection }) => {
        "worklet";
        caret.set({ target, selection });
      },
    },
    [caret],
  );

  return null;
}

function shortcutAt(
  shortcuts: readonly PromptShortcut[],
  tap: NativeTouchEvent,
  current: Selection | undefined,
  caret: Caret | null,
  offset: number,
  inset: number,
  scroll: number,
) {
  const box = caret && caret.target === tap.target ? caret.selection : undefined;
  const start = current?.selection.start ?? box?.start.position;
  const end = current?.selection.end ?? box?.end.position;

  if (start === undefined || end === undefined) return;

  const at = start + offset;
  const match = shortcuts.find((shortcut) => shortcut.start <= at && end + offset <= shortcut.end);

  // A short tap on a spelling suggestion can select the word. Its bounds already identify the phrase.
  if (!match || start !== end) return match;

  // UIKit snaps to a word boundary. Both platforms also snap empty space to the final caret of a line.
  if (box && box.start.position === start && box.end.position === end) {
    const x = box.start.x + (ios ? 0 : inset);
    const y = ios ? (box.start.y + box.end.y) / 2 - scroll : box.start.y;
    const halfLine = (box.end.y - box.start.y) / 2;

    if (Math.abs(tap.locationY - y) > halfLine + 4) return;

    if (at === match.end && tap.locationX > x + 3) return;

    if (at === match.start && tap.locationX < x - 3) return;
  }

  return match;
}

function moved(start: NativeTouchEvent, touch: NativeTouchEvent) {
  return touch.identifier !== start.identifier || Math.hypot(start.pageX - touch.pageX, start.pageY - touch.pageY) > 8;
}

interface Options {
  offset?: number;
  inset?: number;
  onSelect?: (selection: Selection["selection"]) => void;
}

export function usePromptHints(value: MessageValue | undefined, { offset = 0, onSelect, inset = 0 }: Options) {
  const c = useColors();
  const reduced = useReducedMotion();
  const text = value?.text;
  const mentions = value?.mentions;
  const quotes = value?.quotes?.length ? value.quotes : undefined;

  const shortcuts = useMemo(
    () => (text && mentions ? draftShortcuts({ text, mentions, quotes }) : []),
    [text, mentions, quotes],
  );

  const [shown, setShown] = useState<PromptShortcut>();
  const caret = useSharedValue<Caret | null>(null);
  const selection = useRef<Selection>(undefined);
  const scroll = useRef(0);
  const touch = useRef<NativeTouchEvent>(undefined);
  const pending = useRef<ReturnType<typeof setTimeout>>(undefined);

  const cancel = useCallback(() => {
    touch.current = undefined;
    clearTimeout(pending.current);
  }, []);

  const close = useCallback(() => {
    cancel();
    setShown(undefined);
  }, [cancel]);

  useLayoutEffect(() => cancel, [shortcuts, offset, cancel]);

  if (shown && !shortcuts.includes(shown)) setShown(undefined);

  const enabled = shortcuts.length > 0 && text !== undefined;

  function release({ nativeEvent }: GestureResponderEvent) {
    const tap = touch.current;
    touch.current = undefined;

    if (!tap || moved(tap, nativeEvent) || nativeEvent.timestamp - tap.timestamp > 350) return;

    // Selection can arrive before or after release. Repeated taps at the same caret produce no new event.
    pending.current = setTimeout(() => {
      const shortcut = shortcutAt(shortcuts, tap, selection.current, caret.get(), offset, inset, scroll.current);

      if (shortcut) setShown(shortcut);
    }, motion.micro);
  }

  const events: TextInputProps = {
    onSelectionChange:
      onSelect || value
        ? ({ nativeEvent }) => {
            selection.current = nativeEvent;
            onSelect?.(nativeEvent.selection);

            const { start, end } = nativeEvent.selection;

            if (shown && (offset + start < shown.start || offset + end > shown.end)) setShown(undefined);
          }
        : undefined,
    onScroll: value
      ? ({ nativeEvent }) => {
          const { y } = nativeEvent.contentOffset;

          if (scroll.current === y) return;
          scroll.current = y;
          close();
        }
      : undefined,
    ...(enabled && {
      onTouchStart({ nativeEvent }) {
        cancel();

        if (nativeEvent.touches.length === 1) touch.current = nativeEvent;
      },
      onTouchMove({ nativeEvent }) {
        if (touch.current && moved(touch.current, nativeEvent)) cancel();
      },
      onTouchCancel: cancel,
      // Only the first release consumes the touch, even when both native callbacks fire.
      onPress: release,
      onTouchEnd: release,
      ...instructionActions(shortcuts, text, setShown),
    }),
  };

  return {
    shortcuts,
    events,
    close,
    renderText: enabled ? promptRenderer(text, shortcuts, c.dark, reduced) : undefined,
    panel: (
      <>
        {value && <CaretObserver caret={caret} />}
        {shown && text && <PromptHint shortcut={shown} text={text} onClose={close} />}
      </>
    ),
  };
}

function instructionActions(
  shortcuts: readonly PromptShortcut[],
  text: string,
  show: (shortcut: PromptShortcut) => void,
): Pick<TextInputProps, "accessibilityActions" | "onAccessibilityAction"> {
  const actions = new Map(shortcuts.map((shortcut) => [shortcut.kind, shortcut]));

  return {
    accessibilityActions: [...actions.values()].map(({ start, end, kind }) => ({
      name: kind,
      label: `Show agent instruction for “${text.slice(start, end).replace(/\s+/g, " ")}”`,
    })),
    onAccessibilityAction({ nativeEvent }) {
      const shortcut = shortcuts.find(({ kind }) => kind === nativeEvent.actionName);

      if (!shortcut) return;
      show(shortcut);
      AccessibilityInfo.announceForAccessibility(`${instructionLabel}. ${shortcut.hint}`);
    },
  };
}
