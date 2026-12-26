import { useCallback, useState } from "react";
import { PixelRatio, StyleSheet, Text, View } from "react-native";
import { useIsFocused } from "expo-router";
import { idleDelay, promptEffect, type PromptEffect, type ThreadQuote } from "@canopy/client-state/playful";
import { useReducedMotion } from "../../ui/motion";
import { font, styles, useColors } from "../../ui/theme";
import type { MessageDraft } from "../composer/useMessageDraft";
import { startsWithShellCommand } from "../threads/sandbox";
import { useBriefLine, usePlayful, useThreadAside } from "./mode";
import { PlayfulQuote } from "./PlayfulQuote";
import { PromptBurst } from "./PromptBurst";

/** Only ordinary thread editors opt in. A thread can be writable without being idle. */
export type PlayfulPrompt = "new" | { threadId: string; idleSince?: number };

export function newPrompt({ persistent, value, files }: MessageDraft, error: string): PlayfulPrompt | undefined {
  if (error || persistent?.locked || persistent?.reconciling || (!value.text && files.files.length)) return;

  return "new";
}

export function usePromptDecoration(prompt: PlayfulPrompt | undefined, text: string, compact = false) {
  const mode = usePlayful();
  const reduced = useReducedMotion();
  const visible = useIsFocused();
  const [effect, setEffect] = useState<PromptEffect>();
  const clearEffect = useCallback(() => setEffect(undefined), []);
  const active = mode.enabled && visible && prompt;
  const thread = active && active !== "new" ? active : undefined;
  const shell = active && startsWithShellCommand(text);
  const animate = active && !compact && !shell && !reduced;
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

  return {
    // Called only for a native edit, never for draft hydration, a rewind or a change of selection.
    typed(next: string, caret: number) {
      if (!animate || effect) return;
      const kind = promptEffect(next.slice(Math.max(0, caret - 48), caret), next.slice(caret, caret + 2));

      if (kind && mode.effect(kind, reduced)) setEffect(kind);
    },
    glow: Boolean(animate),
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
