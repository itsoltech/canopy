import { Text } from "react-native";
import { palette } from "@canopy/ui";
import { promptHighlights } from "@canopy/client-state/playful";

/** Use the input's existing attributed text. No second editor or overlay needs to follow the caret. */
export function promptRenderer(dark: boolean) {
  const highlights = promptHighlights();

  return (text: string) => {
    const parts = [];
    let at = 0;

    for (const { from, to, tint } of highlights(text)) {
      if (from > at) parts.push(text.slice(at, from));

      const color = palette[tint][dark ? 300 : 700];

      parts.push(
        <Text
          key={from}
          style={{
            color,
            textShadowColor: `${color}80`,
            textShadowOffset: { width: 0, height: 0 },
            textShadowRadius: 6,
          }}
        >
          {text.slice(from, to)}
        </Text>,
      );
      at = to;
    }

    if (!at) return text;

    if (at < text.length) parts.push(text.slice(at));

    return parts;
  };
}
