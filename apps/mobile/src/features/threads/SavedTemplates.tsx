import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useIsFocused } from "expo-router";
import type { SavedTemplate } from "@canopy/client-state/discovery/answer-records";
import { useColors, useTypography } from "../../ui/theme";
import { useSession } from "../../state/session";
import { Button, Notice } from "../../ui/components";
import { toast } from "../../ui/Toast";
import { useDiscovery } from "../explore/actions";
import { SettingsGroup, SettingsRow } from "../settings/SettingsGroup";
import { confirmAction } from "../settings/resource";
import { useCopyText } from "../viewers/useCopyText";
import { removeTemplate, savedTemplates } from "./saved-templates";

export function SavedTemplates() {
  const { session } = useSession();
  const scope = session?.deviceId;

  return scope ? <TemplateList key={scope} scope={scope} /> : null;
}

function TemplateList({ scope }: { scope: string }) {
  const focused = useIsFocused();
  const [rows, setRows] = useState<SavedTemplate[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!focused) return;
    let active = true;
    void savedTemplates(scope).then(
      (templates) => {
        if (active) {
          setRows(templates);
          setFailed(false);
        }
      },
      () => {
        if (active) setFailed(true);
      },
    );

    return () => {
      active = false;
    };
  }, [focused, scope]);

  function remove(row: SavedTemplate) {
    confirmAction("Delete template", `Remove “${row.name}” from this device.`, () => {
      void removeTemplate(scope, row.id)
        .then(() => setRows((current) => current.filter((item) => item.id !== row.id)))
        .catch(() => toast("Could not delete the template. Try again."));
    });
  }

  if (failed)
    return <Notice error>Could not load templates on this device. Reopen Explore Canopy to try again.</Notice>;

  if (!rows.length) return null;

  return (
    <SettingsGroup title="Saved templates" description="Available on this device only.">
      {rows.map((row) => (
        <TemplateRow key={row.id} row={row} remove={() => remove(row)} />
      ))}
    </SettingsGroup>
  );
}

function TemplateRow({ row, remove }: { row: SavedTemplate; remove: () => void }) {
  const discovery = useDiscovery();
  const c = useColors();
  const type = useTypography();
  const { copied, copy } = useCopyText(row.message);

  return (
    <SettingsRow title={row.name}>
      <Text style={[type.small, { color: c.muted }]} numberOfLines={2}>
        {row.message}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 4 }}>
        <Button
          size="sm"
          reserveTouchTarget
          title="Use template"
          label={`Use template ${row.name}`}
          onPress={() => discovery.draft({ message: row.message })}
        />
        <Button
          size="sm"
          reserveTouchTarget
          variant="ghost"
          style={{ minWidth: 80 }}
          title={copied ? "Copied" : "Copy"}
          label={`Copy ${row.name}`}
          onPress={() => void copy()}
        />
        <Button
          size="sm"
          reserveTouchTarget
          variant="ghost"
          title="Delete"
          label={`Delete ${row.name}`}
          onPress={remove}
        />
      </View>
    </SettingsRow>
  );
}
