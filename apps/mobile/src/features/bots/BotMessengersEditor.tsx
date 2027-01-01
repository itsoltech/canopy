import { useRef, useState } from "react";
import { Text, View } from "react-native";
import type { ui } from "@canopy/contracts";
import { Button, Field, Notice, Sheet } from "../../ui/components";
import { styles, useColors } from "../../ui/theme";
import { SettingChoice, SettingOptions, SettingsActions, SettingsRow, SettingToggle } from "../settings/SettingsGroup";
import { messengerProvider, messengerStatus } from "../settings/messenger-accounts";
import { BotMessengersDiscord } from "./BotMessengersDiscord";
import { initialDraft, prepareRoute, serviceFor, type RouteDraft } from "./messenger-routes";

export interface RouteSelection {
  account: ui.MessengerAccount;
  choices?: ui.MessengerAccount[];
  route?: ui.BotMessengerRoute;
}

interface Props {
  selection: RouteSelection;
  botId: string;
  busy: boolean;
  disabled: boolean;
  offline: boolean;
  directory: boolean;
  onClose: () => void;
  onSave: (route: ui.BotMessengerRoute, account: ui.MessengerAccount) => Promise<string>;
}

export function BotMessengersEditor({ selection, botId, busy, disabled, offline, directory, onClose, onSave }: Props) {
  const { route, choices } = selection;
  const [account, setAccount] = useState(selection.account);
  const [draft, setDraft] = useState(() => initialDraft(route));
  const drafts = useRef(new Map<string, RouteDraft>());
  const [issue, setIssue] = useState("");
  const service = serviceFor(account);
  const provider = messengerProvider(account);

  function choose(id: string) {
    const next = choices?.find((item) => item.id === id);

    if (!next || next.id === account.id || route) return;
    // Keep unsaved input local to its account. Never carry grants across messengers.
    drafts.current.set(account.id, draft);
    setAccount(next);
    setDraft(drafts.current.get(next.id) ?? initialDraft());
    setIssue("");
  }

  function change(patch: Partial<RouteDraft>) {
    setIssue("");
    setDraft((current) => ({ ...current, ...patch }));
  }

  async function save() {
    if (busy || disabled) return;
    const result = prepareRoute(botId, account, route, draft);

    if ("error" in result) {
      setIssue(result.error);

      return;
    }

    const error = await onSave(result.route, account);

    if (error) setIssue(error);
  }

  if (!service) return null;
  const discord = directory && provider === "discord" ? account.id : undefined;

  return (
    <Sheet
      visible
      title={route ? "Edit message route" : "Add message route"}
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <>
          {offline ? (
            <Notice>You’re offline. Reconnect to save this route.</Notice>
          ) : issue ? (
            <Notice error>{issue}</Notice>
          ) : null}
          <SettingsActions>
            <Button title="Cancel" disabled={busy} onPress={onClose} />
            <Button title="Save route" variant="primary" busy={busy} disabled={disabled} onPress={() => void save()} />
          </SettingsActions>
        </>
      }
    >
      <AccountField account={account} choices={choices} onChange={choose} disabled={disabled} />
      {provider === "slack" && !route && (
        <Notice>In your private conversation, ask this bot to find Slack member and channel IDs.</Notice>
      )}
      <IdField
        label="Allowed author IDs"
        value={draft.users}
        onChange={(users) => change({ users })}
        description={service.authors}
        placeholder={service.authorExample}
        disabled={disabled}
        directory={discord}
        kind="users"
      />
      <IdField
        label={draft.directMessages && !draft.mentions && !draft.observe ? "Channel IDs (optional)" : "Channel IDs"}
        value={draft.channels}
        onChange={(channels) => change({ channels })}
        description={service.channels}
        placeholder={service.channelExample}
        disabled={disabled}
        directory={discord}
        kind="channels"
      />
      <MessageOptions draft={draft} onChange={change} disabled={disabled} />
      {provider === "slack" && route?.channelContext !== false && (
        <Notice>
          Canopy keeps messages from allowed authors in selected channels for context, even without mentions.
        </Notice>
      )}
      <SettingOptions
        title="Default reply destination"
        value={draft.delivery}
        options={[
          { value: "reply", label: "Reply in " + service.name },
          { value: "notify", label: "Notify me in Canopy" },
        ]}
        onChange={(delivery) => change({ delivery })}
        disabled={disabled}
      />
      <Field
        label="Route instructions (optional)"
        value={draft.instructions}
        onChangeText={(instructions) => change({ instructions })}
        editable={!disabled}
        maxLength={10000}
        multiline
        returnKeyType="default"
        style={{ minHeight: 96, maxHeight: 176, textAlignVertical: "top" }}
      />
      <Notice>This bot shares one conversation across Canopy and its messengers.</Notice>
    </Sheet>
  );
}

function AccountField({
  account,
  choices,
  onChange,
  disabled,
}: {
  account: ui.MessengerAccount;
  choices: ui.MessengerAccount[] | undefined;
  onChange: (id: string) => void;
  disabled: boolean;
}) {
  const service = serviceFor(account);
  const status = service ? service.name + " Bot · " + messengerStatus(account) : messengerStatus(account);

  if (!choices || choices.length < 2) return <SettingsRow title={account.name} description={status} />;

  return (
    <SettingChoice
      title="Messenger account"
      compact
      value={account.id}
      onChange={onChange}
      disabled={disabled}
      options={choices.map((item) => ({
        label: item.name,
        description: serviceFor(item)?.name,
        wrapLabel: true,
        value: item.id,
      }))}
      description={status}
    />
  );
}

function IdField({
  label,
  value,
  onChange,
  description,
  placeholder,
  disabled,
  directory,
  kind,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  description: string;
  placeholder: string;
  disabled: boolean;
  directory: string | undefined;
  kind: "users" | "channels";
}) {
  const c = useColors();

  return (
    <View style={{ gap: 6 }}>
      <Field
        label={label}
        value={value}
        onChangeText={onChange}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        editable={!disabled}
        placeholder={placeholder}
        multiline
        submitBehavior="blurAndSubmit"
        style={{ minHeight: 48, maxHeight: 120, textAlignVertical: "top" }}
      />
      <Text style={[styles.meta, { color: c.muted }]}>{description}</Text>
      {directory && (
        <BotMessengersDiscord
          key={directory}
          accountId={directory}
          kind={kind}
          value={value}
          onChange={onChange}
          disabled={disabled}
        />
      )}
    </View>
  );
}

function MessageOptions({
  draft,
  onChange,
  disabled,
}: {
  draft: RouteDraft;
  onChange: (patch: Partial<RouteDraft>) => void;
  disabled: boolean;
}) {
  return (
    <View style={{ gap: 12 }}>
      <SettingToggle
        title="Receive direct messages"
        value={draft.directMessages}
        onChange={(directMessages) => onChange({ directMessages })}
        disabled={disabled}
      />
      <SettingToggle
        title="Receive mentions in selected channels"
        value={draft.mentions}
        onChange={(mentions) => onChange({ mentions })}
        disabled={disabled}
      />
      <SettingToggle
        title="Monitor selected channels"
        value={draft.observe}
        onChange={(observe) => onChange({ observe })}
        description="Messages from allowed authors start turns without mentions and use model tokens."
        disabled={disabled}
      />
    </View>
  );
}
