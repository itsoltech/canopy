import { View } from "react-native";
import { acpArgumentsDescription, argumentRows, type ArgumentRow } from "@canopy/ui/acp-agent";
import { Button, Field, IconButton } from "../../ui/components";
import { SettingsGroup, SettingToggle } from "./SettingsGroup";

interface Props {
  binaryPath: string;
  onBinary: (value: string) => void;
  args: ArgumentRow[];
  onArgs: (args: ArgumentRow[]) => void;
  inherited?: { binaryPath: string; launchArgs: readonly string[] };
  overrideArgs?: boolean;
  onOverride?: (value: boolean) => void;
}

export function AcpCommandFields({ binaryPath, onBinary, args, onArgs, inherited, overrideArgs, onOverride }: Props) {
  return (
    <SettingsGroup title="Command" description={acpArgumentsDescription}>
      <Field
        label="Executable"
        value={binaryPath}
        onChangeText={onBinary}
        placeholder={inherited?.binaryPath ?? "opencode"}
        autoCapitalize="none"
        autoCorrect={false}
      />
      {inherited && onOverride && (
        <SettingToggle
          title="Override launch arguments"
          value={!!overrideArgs}
          onChange={(next) => {
            if (next) onArgs(argumentRows(inherited.launchArgs));
            onOverride(next);
          }}
        />
      )}
      {(!inherited || overrideArgs) && (
        <>
          {args.map((row, index) => (
            <View key={row.key} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Field
                  label={`Argument ${index + 1}`}
                  value={row.value}
                  onChangeText={(value) => onArgs(args.map((arg) => (arg.key === row.key ? { ...row, value } : arg)))}
                  multiline
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>
              <IconButton
                icon="trash"
                label={`Remove argument ${index + 1}`}
                onPress={() => onArgs(args.filter((arg) => arg.key !== row.key))}
              />
            </View>
          ))}
          <Button icon="plus" title="Add argument" onPress={() => onArgs([...args, ...argumentRows([""])])} />
        </>
      )}
    </SettingsGroup>
  );
}
