import { useMemo, useState } from "react";
import { FlatList, View } from "react-native";
import { Button, IconButton, Notice, Sheet } from "../../ui/components";
import { PickerRow } from "../../ui/Picker";
import { SearchField } from "../../ui/SearchField";
import { useSettingsResource } from "../settings/resource";
import { splitIds } from "./messenger-routes";

interface Props {
  accountId: string;
  kind: "users" | "channels";
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}

export function BotMessengersDiscord(props: Props) {
  const [open, setOpen] = useState(false);
  const title = props.kind === "users" ? "Choose users" : "Choose channels";

  return (
    <>
      <Button title={title} onPress={() => setOpen(true)} disabled={props.disabled} />
      {open && <Directory {...props} title={title} onClose={() => setOpen(false)} />}
    </>
  );
}

// The directory can include 2,000 channels. Only mount rows near the viewport.
function Directory({
  accountId,
  kind,
  title,
  value,
  onChange,
  disabled,
  onClose,
}: Props & { title: string; onClose: () => void }) {
  const [query, search] = useState("");
  // Missing directory entries still represent saved permissions.
  const [selected, select] = useState(() => new Set(splitIds(value)));

  const directory = useSettingsResource("ManageDiscordAccess:directory:" + accountId, (api, signal) =>
    api.manageDiscordAccess({ accountId, action: "directory" }, { signal }),
  );

  const items = directory.data?.[kind];

  const matches = useMemo(() => {
    const term = query.trim().toLowerCase();

    return term
      ? items?.filter((item) => [item.name, item.id, item.server].join(" ").toLowerCase().includes(term))
      : items;
  }, [items, query]);

  const loading = directory.initialLoading || directory.loading;
  const unavailable = !!directory.error || !directory.data?.connected;

  function toggle(id: string) {
    select((current) => {
      const next = new Set(current);

      if (next.has(id)) next.delete(id);
      else next.add(id);

      return next;
    });
  }

  return (
    <Sheet
      visible
      title={title}
      onClose={onClose}
      scroll={false}
      footer={
        <Button
          title="Apply selection"
          variant="primary"
          disabled={disabled || loading || unavailable}
          onPress={() => {
            onChange([...selected].join(", "));
            onClose();
          }}
        />
      }
    >
      <View style={{ padding: 16, gap: 8 }}>
        <SearchField
          label={kind === "users" ? "Find a Discord user" : "Find a Discord channel"}
          placeholder="Name or ID"
          value={query}
          onChange={search}
          action={
            <IconButton
              icon="arrow-path"
              label="Refresh Discord directory"
              disabled={disabled}
              busy={loading}
              onPress={() => void directory.reload().catch(() => undefined)}
            />
          }
        />
        {loading ? (
          <Notice>Loading Discord {kind}…</Notice>
        ) : unavailable ? (
          <Notice>Canopy couldn’t load Discord {kind}. Refresh or enter IDs in the route.</Notice>
        ) : selected.size >= 100 ? (
          <Notice>Each route allows up to 100 {kind}. Remove an ID to choose another.</Notice>
        ) : null}
      </View>
      <FlatList
        data={matches}
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 12 }}
        renderItem={({ item }) => (
          <PickerRow
            option={{
              value: item.id,
              label: [item.name || item.id, item.server].filter(Boolean).join(" · "),
              description: item.name && item.name !== item.id ? item.id : undefined,
              wrapLabel: true,
              disabled: disabled || unavailable || (selected.size >= 100 && !selected.has(item.id)),
            }}
            selected={selected.has(item.id)}
            checkable="checkbox"
            onPress={() => toggle(item.id)}
          />
        )}
        ListEmptyComponent={
          loading || unavailable ? undefined : (
            <Notice>No matching {kind}. Check the name or enter IDs in the route.</Notice>
          )
        }
      />
    </Sheet>
  );
}
