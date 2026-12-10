import type { ui } from "@canopy/contracts";
import { humanizeKey } from "@canopy/domain/humanize";
import { parseObject } from "@canopy/domain/json";
import { Text, View } from "react-native";
import { Button } from "../../ui/components";
import { useColors, useTypography } from "../../ui/theme";
import { SettingsDisclosure } from "../settings/SettingsDisclosure";

export function MaterialFields({ json, fields }: { json?: string | undefined; fields: string[] }) {
  const c = useColors();
  const type = useTypography();
  const values = parseObject(json ?? "{}");
  const keys = fields.length ? fields : Object.keys(values);

  return (
    <View style={{ gap: 4 }}>
      {keys.map((key) => (
        <Text key={key} selectable style={[type.small, { color: c.muted }]}>
          {humanizeKey(key)}
          {Object.hasOwn(values, key) ? " · " + (values[key] === null ? "Unavailable" : String(values[key])) : ""}
        </Text>
      ))}
    </View>
  );
}

export function RoomEntryMaterials({
  room,
  entry,
  busy,
  onRevoke,
}: {
  room: ui.BotRoom;
  entry: ui.BotRoomEntry;
  busy: boolean;
  onRevoke: (id: string) => void;
}) {
  const c = useColors();
  const type = useTypography();

  return (
    <>
      {entry.materials.map((material) =>
        material.revoked ? (
          <Text key={material.id} style={[type.small, { color: c.muted }]}>
            {material.label} · Access ended
          </Text>
        ) : (
          <SettingsDisclosure key={material.id} title={material.label}>
            <View style={{ gap: 8 }}>
              <Text selectable style={[type.small, { color: c.muted }]}>
                Revision {material.sourceRevision}
              </Text>
              <MaterialFields fields={material.fields} json={material.previewJson} />
              {entry.epoch === room.epoch && !room.archived && (
                <Button
                  title="Revoke access"
                  variant="danger"
                  size="sm"
                  disabled={busy}
                  onPress={() => onRevoke(material.id)}
                />
              )}
            </View>
          </SettingsDisclosure>
        ),
      )}
    </>
  );
}
