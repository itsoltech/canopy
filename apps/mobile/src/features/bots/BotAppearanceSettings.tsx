import { useState } from "react";
import type { bots } from "@canopy/contracts";
import { normalizeColor } from "@canopy/ui/mascot";
import { BotAppearancePalette } from "./BotAppearancePalette";
import { BotMascotGenerator, type MascotGeneration } from "./BotMascotGenerator";
import { Pressable, View } from "react-native";
import { MascotAvatar } from "./BotAvatar";
import { Field, Notice } from "../../ui/components";

export function BotAppearanceSettings({
  id,
  config,
  onChange,
  disabled,
  nameIssue,
  generation,
}: {
  config: bots.BotConfiguration;
  id: string;
  onChange: (config: bots.BotConfiguration) => void;
  disabled: boolean;
  nameIssue?: string | undefined;
  generation?: MascotGeneration | undefined;
}) {
  const [play, setPlay] = useState(0);
  const [selectedAt, setSelectedAt] = useState<number>();

  function pickShape(shape: string) {
    onChange({ ...config, shape });
    setSelectedAt(Date.now());
  }

  return (
    <>
      <View style={{ alignItems: "center" }}>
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
            size={136}
            morphShape
            playful
          />
        </Pressable>
      </View>
      <View style={{ gap: 8, maxWidth: 360, alignSelf: "center", width: "100%" }}>
        <Field
          label="Bot name"
          hideLabel
          placeholder="Name your bot"
          value={config.name}
          editable={!disabled}
          style={{ textAlign: "center" }}
          maxLength={80}
          onChangeText={(name) => onChange({ ...config, name })}
        />
        {nameIssue ? <Notice error>{nameIssue}</Notice> : null}
      </View>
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
      {!normalizeColor(config.color) && <Notice error>Enter a color as #RGB or #RRGGBB.</Notice>}
    </>
  );
}
