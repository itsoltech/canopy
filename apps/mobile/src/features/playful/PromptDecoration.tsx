import { useCallback, useEffect, useRef, useState } from "react";
import { PixelRatio, StyleSheet, Text, View } from "react-native";
import { useIsFocused } from "expo-router";
import { idleDelay, shortcutEffects, type PromptEffect, type ThreadQuote } from "@canopy/client-state/playful";
import { useReducedMotion } from "../../ui/motion";
import { font, styles, useColors } from "../../ui/theme";
import type { MessageDraft } from "../composer/useMessageDraft";
import type { MessageValue } from "../composer/message-value";
import { startsWithShellCommand } from "../threads/sandbox";
import { useBriefLine, usePlayful, useThreadAside } from "./mode";
import { usePromptHints } from "./usePromptHints";
import { PlayfulQuote } from "./PlayfulQuote";
import { PromptBurst } from "./PromptBurst";

/** Only ordinary thread editors opt in. A thread can be writable without being idle. */
export type PlayfulPrompt = "new" | { threadId: string; idleSince?: number };

export function newPrompt({ persistent, value, files }: MessageDraft, error: string): PlayfulPrompt | undefined {
  if (error || persistent?.locked || persistent?.reconciling || (!value.text && files.files.length)) return;

  return "new";
}

export function usePromptDecoration(
  prompt: PlayfulPrompt | undefined,
  value: MessageValue,
  compact: boolean | undefined,
  offset: number,
  onSelect?: (selection: { start: number; end: number }) => void,
) {
  const { text } = value;
  const mode = usePlayful();
  const reduced = useReducedMotion();
  const visible = useIsFocused();
  const [effect, setEffect] = useState<PromptEffect>();
  const clearEffect = useCallback(() => setEffect(undefined), []);
  const active = mode.enabled && visible && prompt;
  const thread = active && active !== "new" ? active : undefined;
  const shell = active && startsWithShellCommand(text);
  const highlight = active && !compact && !shell;
  const hints = usePromptHints(highlight ? value : undefined, { offset, onSelect });
  const animate = highlight && !reduced;
  const notice = useThreadAside(!shell ? thread?.threadId : undefined);
  const idleSince = thread?.idleSince;
  // Keep the standard, shorter placeholder when the system's large text wouldn't fit.
  const empty = !text && !notice && (active === "new" || idleSince !== undefined) && PixelRatio.getFontScale() <= 1.25;
  const idle = empty && compact && idleSince !== undefined;
  const example = empty && !compact;

  const line = useBriefLine(
    idle ? "idle" : example ? "placeholder" : undefined,
    idle ? idleSince + idleDelay : undefined,
  );

  if (!animate && effect) setEffect(undefined);

  // Wait for the edited ranges, so even a typing burst respects code, quoted text and mention boundaries.
  const edit = useRef<{ text: string; caret: number }>(undefined);
  useEffect(() => {
    const pending = edit.current;
    edit.current = undefined;

    if (!pending || pending.text !== text || !animate || effect) return;
    const shortcut = hints.shortcuts.find(({ end }) => end === pending.caret);

    if (!shortcut) return;
    const kind = shortcutEffects[shortcut.kind];

    if (mode.effect(kind, reduced)) setEffect(kind);
  }, [text, animate, effect, hints.shortcuts, mode, reduced]);

  return {
    // Called only for a native edit, never for draft hydration, a rewind or a change of selection.
    typed(next: string, caret: number) {
      if (animate && !effect) edit.current = { text: next, caret };
    },
    hints,
    example: example ? line : undefined,
    notice: idle && line ? { kind: "idle" as const, text: line } : notice,
    decoration: !compact && (effect || notice) && (
      <Decoration notice={notice} effect={animate ? effect : undefined} onEnd={clearEffect} />
    ),
  };
}

function Decoration({ notice, effect, onEnd }: { notice?: ThreadQuote; effect?: PromptEffect; onEnd: () => void }) {
  return (
    <View pointerEvents="none" style={layout.gutter}>
      {effect ? <PromptBurst kind={effect} onEnd={onEnd} /> : notice ? <PlayfulQuote {...notice} /> : null}
    </View>
  );
}

export function CompactNotice({ quote }: { quote: { kind: ThreadQuote["kind"] | "idle"; text: string } }) {
  const c = useColors();
  const idle = quote.kind === "idle";

  return (
    <>
      <PlayfulQuote {...quote} wrap={!idle} />
      {idle && (
        <Text numberOfLines={1} style={[styles.caption, { fontFamily: font.medium, color: c.accent }]}>
          Back to work
        </Text>
      )}
    </>
  );
}

const layout = StyleSheet.create({
  // The text field ends 12 dp before the toolbar. Its controls start 10 dp below that seam.
  gutter: {
    position: "absolute",
    bottom: -8,
    left: 16,
    right: 16,
    height: 18,
    overflow: "hidden",
    justifyContent: "center",
  },
});
