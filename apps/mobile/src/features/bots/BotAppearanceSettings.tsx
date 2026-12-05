import { useState } from "react";
import type { bots } from "@canopy/contracts";
import { mascotShapes, mascotColors } from "@canopy/ui/mascot";
import { PickerSheet, SelectField } from "../../ui/Picker";
import { Pressable, View } from "react-native";
import { MascotAvatar } from "./BotAvatar";
import { Field } from "../../ui/components";

export function BotAppearancePreview({
  config,
  id,
  size,
}: {
  config: bots.BotConfiguration;
  id: string;
  size: number;
}) {
  const [play, setPlay] = useState(0);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Play with ${config.name.trim() || "your bot"}`}
      onPress={() => setPlay((count) => count + 1)}
      style={{ width: size, height: size }}
    >
      <MascotAvatar id={id} shape={config.shape} color={config.color} event={play} reaction={config.name} size={size} />
    </Pressable>
  );
}

export function BotAppearanceSettings({
  id,
  config,
  onChange,
  disabled,
}: {
  config: bots.BotConfiguration;
  id: string;
  onChange: (c: bots.BotConfiguration) => void;
  disabled: boolean;
}) {
  const [picker, setPicker] = useState("");

  return (
    <View style={{ gap: 12 }}>
      <BotAppearancePreview id={id} config={config} size={64} />
      <SelectField
        label="Shape"
        value={mascotShapes.find((s) => s.id === config.shape)?.label || "Round"}
        disabled={disabled}
        onPress={() => setPicker("shape")}
      />
      <SelectField label="Color" value={config.color} disabled={disabled} onPress={() => setPicker("color")} />
      <Field
        label="Custom color"
        value={config.color}
        editable={!disabled}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={7}
        onChangeText={(color) => onChange({ ...config, color })}
        placeholder="#8b5cf6"
      />
      <PickerSheet
        title={picker === "shape" ? "Shape" : "Color"}
        visible={!!picker}
        onClose={() => setPicker("")}
        value={picker === "shape" ? config.shape : config.color}
        sections={[
          {
            options:
              picker === "shape" ? mascotShapes.map((s) => ({ value: s.id, label: s.label })) : [...mascotColors],
          },
        ]}
        onSelect={(value) => onChange({ ...config, [picker === "shape" ? "shape" : "color"]: value })}
      />
    </View>
  );
}
