import { Text } from "react-native";
import { palette } from "@canopy/ui";
import { promptTints } from "@canopy/client-state/playful";
import type { PromptShortcut } from "@canopy/domain/playful-prompts";
import type { Segment } from "../composer/message-value";

/** Use the input's attributed text. Both rendering and taps address the original draft, including hidden citations. */
export function promptRenderer(text: string, shortcuts: readonly PromptShortcut[], dark: boolean, reduced: boolean) {
  return (segment: Segment) => {
    const parts = [];
    let at = segment.start;
    const end = at + segment.text.length;

    for (const shortcut of shortcuts) {
      if (shortcut.end > end) break;

      if (shortcut.start < at) continue;

      if (at < shortcut.start) parts.push(text.slice(at, shortcut.start));

      for (const { from, to, tint } of promptTints(shortcut, text)) {
        const color = palette[tint][dark ? 300 : 700];

        parts.push(
          <Text
            key={from}
            style={{
              color,
              textDecorationLine: "underline",
              ...(!reduced && {
                textShadowColor: `${color}80`,
                textShadowOffset: { width: 0, height: 0 },
                textShadowRadius: 6,
              }),
            }}
          >
            {text.slice(from, to)}
          </Text>,
        );
      }

      at = shortcut.end;
    }

    if (!parts.length) return segment.text;

    if (at < end) parts.push(text.slice(at, end));

    return parts;
  };
}
