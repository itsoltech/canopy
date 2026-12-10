import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { eyeColor, mascotColors, mascotShapes, normalizeColor } from "@canopy/ui/mascot";
import type { bots } from "@canopy/contracts";
import { Field } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { useColors } from "../../ui/theme";
import { MascotAvatar } from "./BotAvatar";

function PaletteOption({
  label,
  selected,
  disabled,
  onPress,
  children,
}: {
  label: string;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  const c = useColors();

  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.option, { backgroundColor: pressed ? c.pressed : "transparent" }]}
    >
      <View style={[styles.ring, { borderColor: selected ? c.text : "transparent" }]}>{children}</View>
    </Pressable>
  );
}

export function BotAppearancePalette({
  config,
  onChange,
  onPickShape,
  selectedAt,
  disabled,
  shapeAction,
}: {
  config: bots.BotConfiguration;
  onChange: (next: bots.BotConfiguration) => void;
  onPickShape: (shape: string) => void;
  selectedAt: number | undefined;
  disabled: boolean;
  shapeAction?: ReactNode;
}) {
  const c = useColors();
  const selectedColor = normalizeColor(config.color);
  const [custom, setCustom] = useState(() => !mascotColors.some(({ value }) => value === selectedColor));

  return (
    <View style={styles.palettes}>
      <View accessibilityRole="radiogroup" accessibilityLabel="Shape" style={[styles.grid, { maxWidth: 240 }]}>
        {mascotShapes.map(({ id, label }) => (
          <PaletteOption
            key={id}
            label={label}
            selected={config.shape === id}
            disabled={disabled}
            onPress={() => onPickShape(id)}
          >
            <MascotAvatar
              id={id}
              shape={id}
              color={config.color}
              size={34}
              alive={config.shape === id}
              selectedAt={selectedAt}
              playful
            />
          </PaletteOption>
        ))}
      </View>
      {shapeAction}
      <View accessibilityRole="radiogroup" accessibilityLabel="Color" style={[styles.grid, { maxWidth: 288 }]}>
        {mascotColors.map(({ value, label }) => (
          <PaletteOption
            key={value}
            label={label}
            selected={!custom && selectedColor === value}
            disabled={disabled}
            onPress={() => {
              setCustom(false);
              onChange({ ...config, color: value });
            }}
          >
            <View style={[styles.swatch, { backgroundColor: value, borderColor: c.ring }]}>
              {!custom && selectedColor === value && <Icon name="check" size={16} color={eyeColor(value)} />}
            </View>
          </PaletteOption>
        ))}
        <PaletteOption
          label="Enter a custom color"
          selected={custom}
          disabled={disabled}
          onPress={() => setCustom(true)}
        >
          <View style={[styles.swatch, { borderColor: c.line }]}>
            <Icon name="plus" color={c.text} />
          </View>
        </PaletteOption>
      </View>
      {custom && (
        <Field
          label="Custom color"
          value={config.color}
          editable={!disabled}
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={7}
          placeholder="#f97316"
          onChangeText={(color) => onChange({ ...config, color })}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  palettes: { gap: 12 },
  grid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", alignSelf: "center", width: "100%" },
  option: { width: 48, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 12 },
  ring: { width: 38, height: 38, borderRadius: 19, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  swatch: { width: 26, height: 26, borderRadius: 13, borderWidth: 1, alignItems: "center", justifyContent: "center" },
});
