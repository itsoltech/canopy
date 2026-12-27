import { useRef, type ComponentRef } from "react";
import { StyleSheet, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { promptGradients, promptTints, shortcutEffects, type PromptEffect } from "@canopy/client-state/playful";
import type { PromptShortcut } from "@canopy/domain/playful-prompts";
import { palette } from "@canopy/ui";
import { promptGlyphs } from "@canopy/ui/prompt-art";
import { AnchoredOverlay } from "../../ui/AnchoredOverlay";
import { font, styles, useColors, useTypography } from "../../ui/theme";
import { useComposerMotion } from "../composer/ComposerFold";

export const instructionLabel = "Agent instruction";

function HintFrame({ effect }: { effect: PromptEffect }) {
  const c = useColors();
  const tones = promptGradients[effect];
  const edge = tones.map((tone) => palette[tone][500]).join(", ");
  const tint = palette[tones[0]][500];

  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { backgroundImage: `linear-gradient(110deg, ${edge})` }]}
    >
      <View
        style={[
          StyleSheet.absoluteFill,
          { backgroundImage: `linear-gradient(to bottom, ${c.overlay}00, ${c.overlay}99)` },
        ]}
      />
      <View
        style={{
          position: "absolute",
          inset: 1,
          borderRadius: 15,
          backgroundColor: c.overlay,
          backgroundImage: `linear-gradient(155deg, ${tint}24, ${tint}00 55%)`,
        }}
      />
    </View>
  );
}

type Phrase = { text: string; shortcut: PromptShortcut };

function HintHeading({ text, shortcut }: Phrase) {
  const c = useColors();
  const effect = shortcutEffects[shortcut.kind];
  const icon = palette[promptGradients[effect][1]][c.dark ? 300 : 600];
  const name = text.slice(shortcut.start, shortcut.end).replace(/\s+/g, " ");
  const parts = promptTints({ ...shortcut, start: 0, end: name.length }, name);

  return (
    <View style={[styles.row, { flex: 1, flexWrap: "wrap", rowGap: 0 }]}>
      <View style={styles.row}>
        <Svg width={20} height={18} viewBox="0 0 22 18" accessible={false}>
          <Path d={promptGlyphs[effect]} fill={icon} fillRule="evenodd" />
        </Svg>
        <Text accessibilityRole="header" style={[styles.overlay, { fontFamily: font.semibold }]}>
          {Array.from(parts, ({ from, to, tint }) => (
            <Text key={from} style={{ color: palette[tint][c.dark ? 300 : 800] }}>
              {name.slice(from, to)}
            </Text>
          ))}
        </Text>
      </View>
      <Text style={[styles.overlayMeta, { marginLeft: "auto", color: c.muted }]}>{instructionLabel}</Text>
    </View>
  );
}

export function PromptHint({
  shortcut,
  text,
  onClose,
  tap,
}: Phrase & { onClose: () => void; tap?: { y: number; height: number } }) {
  const c = useColors();
  const { writing } = useComposerMotion();
  const anchor = useRef<ComponentRef<typeof View>>(null);
  const radius = 2 * useTypography().body.lineHeight;

  return (
    <>
      {/* Leave room for a wrapped phrase, even in messages taller than the viewport. */}
      <View
        ref={anchor}
        pointerEvents="none"
        collapsable={false}
        style={
          tap
            ? {
                position: "absolute",
                right: 0,
                width: 352,
                top: Math.max(-10, tap.y - radius),
                bottom: Math.max(-10, tap.height - tap.y - radius),
              }
            : StyleSheet.absoluteFill
        }
      />
      <AnchoredOverlay
        visible
        hint={{
          heading: <HintHeading text={text} shortcut={shortcut} />,
          background: <HintFrame effect={shortcutEffects[shortcut.kind]} />,
        }}
        label={instructionLabel}
        onClose={onClose}
        anchorMotion={writing}
        maxHeight={220}
        externalAnchor={anchor}
      >
        <Text style={[styles.overlay, { color: c.text, paddingLeft: 8, paddingBottom: 8 }]}>{shortcut.hint}</Text>
      </AnchoredOverlay>
    </>
  );
}
