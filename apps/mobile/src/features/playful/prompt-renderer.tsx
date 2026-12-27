import { Text } from "react-native";
import { palette } from "@canopy/ui";
import { promptTints } from "@canopy/client-state/playful";
import type { PromptRange, PromptShortcut } from "@canopy/domain/playful-prompts";
import type { Segment } from "../composer/message-value";
import { useColors } from "../../ui/theme";

function tintedPhrase(text: string, shortcut: PromptRange, dark: boolean, glow: boolean) {
  return Array.from(promptTints(shortcut, text), ({ from, to, tint }) => {
    const color = palette[tint][dark ? 300 : 700];

    return (
      <Text
        key={from}
        style={{
          color,
          textDecorationLine: "underline",
          ...(glow && {
            textShadowColor: `${color}80`,
            textShadowOffset: { width: 0, height: 0 },
            textShadowRadius: 6,
          }),
        }}
      >
        {text.slice(from, to)}
      </Text>
    );
  });
}

export interface ShortcutActions {
  show: (shortcut: PromptShortcut, pageY: number) => void;
  onLongPress: (() => void) | undefined;
}

export function SentShortcut({
  text,
  shortcut,
  show,
  onLongPress,
}: ShortcutActions & { text: string; shortcut: PromptShortcut }) {
  const c = useColors();
  const phrase = tintedPhrase(text, shortcut, c.dark, false);

  if (!shortcut.hint) return phrase;

  return (
    <Text
      accessibilityRole="button"
      accessibilityLabel={`Show agent instruction for “${text.slice(shortcut.start, shortcut.end).replace(/\s+/g, " ")}”`}
      onPress={({ nativeEvent }) => show(shortcut, nativeEvent.pageY)}
      onLongPress={onLongPress}
    >
      {phrase}
    </Text>
  );
}

/** Use the input's attributed text. Both rendering and taps address the original draft, including hidden citations. */
export function promptRenderer(text: string, shortcuts: readonly PromptRange[], dark: boolean, reduced: boolean) {
  return (segment: Segment) => {
    const parts = [];
    let at = segment.start;
    const end = at + segment.text.length;

    for (const shortcut of shortcuts) {
      if (shortcut.end > end) break;

      if (shortcut.start < at) continue;

      if (at < shortcut.start) parts.push(text.slice(at, shortcut.start));

      parts.push(...tintedPhrase(text, shortcut, dark, !reduced));
      at = shortcut.end;
    }

    if (!parts.length) return segment.text;

    if (at < end) parts.push(text.slice(at, end));

    return parts;
  };
}
