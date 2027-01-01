import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import type { bots } from "@canopy/contracts";
import { Button, Notice, Segmented, Sheet } from "../../ui/components";
import { confirm } from "../../ui/Confirm";
import { Swap } from "../../ui/MotionViews";
import { useColors, useTypography, weightedFont } from "../../ui/theme";
import { SettingsGroup } from "../settings/SettingsGroup";
import { fieldList, kindName, usesBrowser } from "./fields";
import { BrowserGrant, revokeLoginEffect } from "./BrowserAccess";
import { usePersonalVault, type Vault } from "./usePersonalVault";
import { VaultEntryForm } from "./VaultEntryForm";
import { VaultStatus } from "./VaultStatus";
import { VaultHistory } from "./VaultHistory";

function grantLabel(grant: bots.VaultGrant) {
  return `${grant.botName || grant.botId} · ${fieldList(grant.fields)}`;
}

function EntryRow({ vault, entry, grants }: { vault: Vault; entry: bots.VaultEntry; grants: bots.VaultGrant[] }) {
  const c = useColors();
  const t = useTypography();
  const title = `${entry.name} · ${kindName(entry.kind)}`;
  const site = `${title}\n${entry.origin}`;

  function remove() {
    const login = grants.some((grant) => grant.operation === "login" && grant.browserWorkerId)
      ? "\n\n" + revokeLoginEffect
      : "";

    const access = grants.length
      ? "\n\nDeleting this entry also revokes the following access.\n" + grants.map(grantLabel).join("\n")
      : "";

    confirm({
      title: "Delete entry?",
      description: site + "\n" + fieldList(entry.fields) + access + login + "\n\nYou can’t undo this.",
      confirm: "Delete entry",
      action: () => void vault.run({ action: "delete", entryId: entry.id }),
    });
  }

  function revoke(grant: bots.VaultGrant) {
    const login = grant.operation === "login" && grant.browserWorkerId ? "\n\n" + revokeLoginEffect : "";

    confirm({
      title: "Revoke access?",
      description: site + "\n" + grantLabel(grant) + login + "\n\nThe entry stays in your vault.",
      confirm: "Revoke access",
      action: () => void vault.run({ action: "revoke", grantId: grant.id }),
    });
  }

  return (
    <View style={{ gap: 12 }}>
      <View style={{ gap: 4 }}>
        <Text style={[t.body, weightedFont(t.body.fontFamily, "semibold"), { color: c.text }]}>{title}</Text>
        <Text style={[t.small, { color: c.soft }]}>{entry.origin}</Text>
        <Text style={[t.small, { color: c.muted }]}>{fieldList(entry.fields)}</Text>
      </View>
      {grants.length > 0 && (
        <View style={{ gap: 10, borderTopWidth: 1, borderColor: c.rule, paddingTop: 10 }}>
          <Text style={[t.small, weightedFont(t.small.fontFamily, "medium"), { color: c.text }]}>Bot permissions</Text>
          {grants.map((grant) => (
            <View key={grant.id} style={{ gap: 8, alignItems: "flex-start" }}>
              <Text style={[t.small, { color: c.soft }]}>{grantLabel(grant)}</Text>
              {usesBrowser(grant.operation) && <BrowserGrant grant={grant} />}
              <Button
                size="sm"
                title="Revoke access"
                label={`Revoke access for ${grantLabel(grant)}`}
                disabled={vault.locked}
                onPress={() => revoke(grant)}
              />
            </View>
          ))}
        </View>
      )}
      <Button
        title="Delete entry"
        label={`Delete entry ${entry.name}`}
        size="sm"
        variant="danger"
        style={{ alignSelf: "flex-start" }}
        disabled={vault.locked}
        onPress={remove}
      />
    </View>
  );
}

const sections = [
  { value: "entries", label: "Entries" },
  { value: "history", label: "History" },
] as const;

export function PersonalVaultSheet({
  botId,
  disabled,
  onClose,
}: {
  botId: string;
  disabled: boolean;
  onClose: () => void;
}) {
  const vault = usePersonalVault(botId, disabled);
  const [creating, setCreating] = useState(false);
  const [windowId, setWindowId] = useState(0);
  const [section, setSection] = useState<"entries" | "history">("entries");
  const { data } = vault;
  const managing = data && !vault.unavailable && !vault.failed && !creating;

  function close() {
    if (!creating) return onClose();
    // The native sheet has finished dismissing. Open a fresh window for the entries.
    setWindowId((id) => id + 1);
    setCreating(false);
  }

  return (
    <Sheet
      key={windowId}
      title={creating ? "Add vault entry" : "Personal vault"}
      visible
      scroll={!managing}
      onClose={close}
    >
      {!data || vault.unavailable || vault.failed ? (
        <VaultStatus vault={vault} />
      ) : creating ? (
        <>
          <Notice>You choose which bots can use this entry.</Notice>
          <VaultEntryForm vault={vault} onSaved={() => setCreating(false)} />
        </>
      ) : (
        <View
          style={{ flex: 1, width: "100%", maxWidth: 600, alignSelf: "center", paddingTop: 12, paddingHorizontal: 20 }}
        >
          <Segmented options={sections} value={section} onChange={setSection} />
          <Swap value={section} style={{ flex: 1 }}>
            {section === "history" ? (
              <VaultHistory botId={botId} first={data} locked={vault.locked} refresh={vault.retry} />
            ) : (
              <ScrollView
                contentContainerStyle={{ gap: 16, paddingVertical: 16 }}
                contentInsetAdjustmentBehavior="never"
              >
                <Notice>Manage entries and bot access on the paired computer.</Notice>
                {!!vault.error && <Notice error>{vault.error}</Notice>}
                <SettingsGroup
                  title={data.entries.length ? "Saved entries" : "No saved entries"}
                  actions={
                    <Button title="Add entry" icon="plus" disabled={vault.locked} onPress={() => setCreating(true)} />
                  }
                >
                  {!data.entries.length && <Notice>Save a login, address or Plausible API key for later use.</Notice>}
                  {data.entries.map((entry) => (
                    <EntryRow
                      key={entry.id}
                      vault={vault}
                      entry={entry}
                      grants={data.grants.filter((grant) => grant.entryId === entry.id)}
                    />
                  ))}
                </SettingsGroup>
              </ScrollView>
            )}
          </Swap>
        </View>
      )}
    </Sheet>
  );
}
