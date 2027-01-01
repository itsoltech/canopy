import { useState, type ReactNode } from "react";
import type { bots } from "@canopy/contracts";
import { normalizeColor } from "@canopy/ui/mascot";
import { BotAppearancePalette } from "./BotAppearancePalette";
import { BotMascotGenerator, type MascotGeneration } from "./BotMascotGenerator";
import { Pressable, StyleSheet, View } from "react-native";
import { MascotAvatar } from "./BotAvatar";
import { BotFormSection } from "./BotFormSection";
import { Field, Notice } from "../../ui/components";

export function BotAppearanceSettings({
  id,
  config,
  onChange,
  disabled,
  nameIssue,
  generation,
  instructions,
}: {
  config: bots.BotConfiguration;
  id: string;
  onChange: (config: bots.BotConfiguration) => void;
  disabled: boolean;
  nameIssue?: string | undefined;
  generation?: MascotGeneration | undefined;
  instructions?: ReactNode;
}) {
  const [play, setPlay] = useState(0);
  const [selectedAt, setSelectedAt] = useState<number>();

  function pickShape(shape: string) {
    onChange({ ...config, shape });
    setSelectedAt(Date.now());
  }

  const creating = !!instructions;

  const palette = (
    <BotAppearancePalette
      config={config}
      onChange={onChange}
      selectedAt={selectedAt}
      onPickShape={pickShape}
      disabled={disabled}
      shapeAction={
        generation && (
          <BotMascotGenerator current={config} generation={generation} disabled={disabled} onPick={pickShape} />
        )
      }
    />
  );

  return (
    <>
      <View style={creating ? layout.row : layout.column}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Play with ${config.name.trim() || "your bot"}`}
          onPress={() => setPlay((count) => count + 1)}
        >
          <MascotAvatar
            id={id}
            shape={config.shape}
            color={config.color}
            event={play}
            selectedAt={selectedAt}
            reaction={config.name}
            size={creating ? 72 : 136}
            morphShape
            playful
          />
        </Pressable>
        <View style={creating ? layout.newName : layout.name}>
          <Field
            label="Bot name"
            hideLabel={!creating}
            placeholder={creating ? "Orbit" : "Name your bot"}
            value={config.name}
            editable={!disabled}
            style={!creating && layout.center}
            maxLength={80}
            onChangeText={(name) => onChange({ ...config, name })}
          />
          {nameIssue ? <Notice error>{nameIssue}</Notice> : null}
        </View>
      </View>
      {instructions}
      {creating ? (
        <BotFormSection title="Edit appearance" disabled={disabled}>
          {palette}
        </BotFormSection>
      ) : (
        palette
      )}
      {!normalizeColor(config.color) && <Notice error>Enter a color as #RGB or #RRGGBB.</Notice>}
    </>
  );
}

const layout = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  column: { alignItems: "center", gap: 12 },
  newName: { flex: 1, gap: 8 },
  name: { gap: 8, maxWidth: 360, width: "100%" },
  center: { textAlign: "center" },
});
