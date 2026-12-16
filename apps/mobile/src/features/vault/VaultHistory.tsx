import { memo, useMemo, useRef, useState } from "react";
import { FlatList, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import type { bots } from "@canopy/contracts";
import { Checkbox } from "../../ui/Checkbox";
import { Button, IconButton, Notice } from "../../ui/components";
import { SearchField } from "../../ui/SearchField";
import { useColors, useTypography, weightedFont } from "../../ui/theme";
import { useDateTime } from "../settings/display";
import { fieldList, kindName } from "./fields";
import { useVaultActivity } from "./useVaultActivity";

const actions = new Map([
  ["save", "Save entry"],
  ["granted", "Grant access"],
  ["declined", "Decline request"],
  ["reported", "Report payment"],
  ["revoke", "Revoke access"],
  ["delete", "Delete entry"],
  ["read_site_stats", "Read site statistics"],
  ["browser_login", "Sign-in details"],
  ["browser_fill", "Form details"],
  ["browser_restore", "Session restore"],
]);

const results = new Map([
  ["saved", "Entry saved"],
  ["granted", "Access granted"],
  ["declined", "Request declined"],
  ["reported", "You reported a payment"],
  ["revoked", "Access revoked"],
  ["deleted", "Entry deleted"],
  ["read", "Site statistics read"],
  ["released", "Sent to browser"],
]);

function summary(row: bots.VaultActivity) {
  const result = results.get(row.result);
  const action = actions.get(row.action);

  if (result && action && !row.action.startsWith("browser_") && row.result !== "released") return result;

  return `${action || "Vault activity"} · ${result || "Result unavailable"}`;
}

function operation(row: bots.VaultActivity) {
  return row.operation === "payment" ? "Payment" : kindName(row.operation);
}

const ActivityRow = memo(function ActivityRow({ item }: { item: bots.VaultActivity }) {
  const c = useColors();
  const t = useTypography();
  const date = useDateTime();
  const bot = item.botName || item.botId;

  return (
    <View style={[layout.row, { borderColor: c.rule }]}>
      <Text style={[t.body, weightedFont(t.body.fontFamily, "medium"), { color: c.text }]}>{summary(item)}</Text>
      <Text style={[t.small, { color: c.muted }]}>
        {item.createdAt ? date(item.createdAt.seconds) : "Time unavailable"}
      </Text>
      <Text style={[t.body, { color: c.text }]}>{bot || "Bot unavailable"}</Text>
      <Text style={[t.small, { color: c.soft }]}>{item.origin || "Site unavailable"}</Text>
      {!!item.purpose && <Text style={[t.small, { color: c.text }]}>{item.purpose}</Text>}
      {!!item.taskId && (
        <Text selectable style={[t.small, { color: c.muted }]}>
          Task ID {item.taskId}
        </Text>
      )}
      <Text style={[t.small, { color: c.soft }]}>
        {operation(item)}
        {item.fields.length ? ` · ${fieldList(item.fields)}` : ""}
      </Text>
    </View>
  );
});

interface Props {
  botId: string;
  first: bots.PersonalVault;
  locked: boolean;
  refresh: () => void;
}

export function VaultHistory({ botId, first, locked, refresh }: Props) {
  const page = useVaultActivity(botId, first, locked);
  const [query, setQuery] = useState("");
  const [current, setCurrent] = useState(false);
  const list = useRef<FlatList<bots.VaultActivity>>(null);
  const filtered = current || !!query.trim();
  const { height } = useWindowDimensions();
  const keyboard = useKeyboardState((state) => state.height);
  const compact = keyboard > 0 && height - keyboard < 500;

  function showFirst() {
    list.current?.scrollToOffset({ offset: 0, animated: false });
  }

  const rows = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);

    return page.items.filter((item) => {
      if (current && item.botId !== botId) return false;

      if (!words.length) return true;

      const text = [
        item.botName,
        item.botId,
        item.origin,
        item.purpose,
        item.taskId,
        operation(item),
        fieldList(item.fields),
        summary(item),
      ]
        .join(" ")
        .toLowerCase();

      return words.every((word) => text.includes(word));
    });
  }, [page.items, query, current, botId]);

  return (
    <>
      <View style={layout.search}>
        <View style={{ flex: 1 }}>
          <SearchField
            label="Search loaded history by bot, site or task"
            placeholder="Bot, site or task"
            value={query}
            onChange={(value) => {
              showFirst();
              setQuery(value);
            }}
          />
        </View>
        <IconButton
          icon="arrow-path"
          label="Refresh history"
          disabled={locked || page.loading}
          onPress={() => {
            showFirst();
            refresh();
          }}
        />
      </View>
      {!compact && (
        <Checkbox
          label="This bot only"
          checked={current}
          onChange={(value) => {
            showFirst();
            setCurrent(value);
          }}
        />
      )}
      <FlatList
        ref={list}
        data={rows}
        keyExtractor={(item, index) => item.id || String(index)}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        initialNumToRender={5}
        maxToRenderPerBatch={5}
        windowSize={5}
        contentContainerStyle={{ paddingBottom: 20 }}
        renderItem={({ item }) => <ActivityRow item={item} />}
        ListHeaderComponent={
          compact && current ? (
            <Notice>This bot only</Notice>
          ) : filtered && page.cursor && !compact ? (
            <Notice>Filters apply to loaded history.</Notice>
          ) : undefined
        }
        ListEmptyComponent={<Notice>{filtered ? "No matching activity" : "No vault activity yet"}</Notice>}
        ListFooterComponent={
          page.cursor ? (
            <View style={{ gap: 8, paddingTop: 16 }}>
              {page.failed && (
                <Notice error>Canopy couldn’t load older activity. Check the connection and retry.</Notice>
              )}
              <Button
                title={page.failed ? "Retry" : "Load older activity"}
                busy={page.loading}
                disabled={locked || page.loading}
                onPress={() => void page.more()}
              />
            </View>
          ) : undefined
        }
      />
    </>
  );
}

const layout = StyleSheet.create({
  search: { flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 16, paddingBottom: 8 },
  row: { gap: 4, paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth },
});
