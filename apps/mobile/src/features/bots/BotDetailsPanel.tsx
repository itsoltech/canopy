import { PersonalVaultSheet } from "../vault/PersonalVaultSheet";
import { RoomFinishPolicy } from "../bot-rooms/RoomFinishPolicy";
import { Text, View } from "react-native";
import { useState } from "react";
import type { bots } from "@canopy/contracts";
import type { MascotState } from "@canopy/ui/mascot-expression";
import { modelDisplayName } from "@canopy/domain/model-name";
import { botSummaryCopy, learnFromConversation } from "@canopy/domain/bot-chat";
import { Button, Sheet } from "../../ui/components";
import { useSettingsResource } from "../settings/resource";
import { BotSummarySheet } from "./BotSummarySheet";
import { BotSettings } from "./BotSettings";
import { SettingsGroup } from "../settings/SettingsGroup";
import { SettingsDisclosure } from "../settings/SettingsDisclosure";
import { useAppearance } from "../../state/appearance";
import { styles, useColors, useTypography } from "../../ui/theme";
import { BotAvatar } from "./BotAvatar";
import { BotSchedules } from "./BotSchedules";
import { BotWaitingCards } from "./BotWaitingCards";

interface BotDetailProps {
  localBotId: string;
  bot: bots.Bot | undefined;
  conversation?: bots.BotConversation;
  mascotState: MascotState;
  delegatedThreads: bots.Bot["delegatedThreads"];
  visible: boolean;
  onClose: () => void;
  selectedRule?: string;
  readOnly?: boolean;
  onFinding?: (id: string) => void;
  onReveal?: (approvalId: string) => void;
  onLearn?: (() => void) | undefined;
}

export function BotDetailsPanel({
  localBotId,
  bot,
  conversation,
  mascotState,
  delegatedThreads,
  visible,
  onClose,
  selectedRule = "",
  readOnly = true,
  onReveal,
  onFinding,
  onLearn,
}: BotDetailProps) {
  const c = useColors();
  const { threadsEnabled } = useAppearance();
  const settingsBot = conversation?.bot;
  const [settings, setSettings] = useState(false);
  const [vault, setVault] = useState(false);
  const [summary, setSummary] = useState(false);
  const capabilities = useSettingsResource("GetClientCapabilities", (api) => api.getClientCapabilities({}), visible);

  const canManage =
    localBotId &&
    localBotId === settingsBot?.id &&
    !settingsBot.archived &&
    capabilities.data?.methods.includes("GetPersonalVault") &&
    capabilities.data.methods.includes("UpdatePersonalVault");

  if (localBotId && canManage && visible && vault)
    return (
      <PersonalVaultSheet key={localBotId} botId={localBotId} disabled={readOnly} onClose={() => setVault(false)} />
    );

  if (settingsBot && visible && (settings || selectedRule))
    return (
      <BotSettings
        key={settingsBot.id}
        bot={settingsBot}
        selectedRule={selectedRule}
        onClose={() => {
          setSettings(false);

          if (selectedRule) onClose();
        }}
      />
    );

  return (
    <>
      <Sheet title="Bot details" visible={visible && !summary} onClose={onClose}>
        {bot && (
          <>
            <BotIdentity
              bot={bot}
              mascotState={mascotState}
              readOnly={readOnly || !conversation}
              onEdit={() => setSettings(true)}
            />
            {conversation && onReveal && <BotWaitingCards approvals={conversation.approvals} onReveal={onReveal} />}
            <SettingsGroup title="Conversation">
              <SettingsDisclosure title="Instructions">
                <Text selectable style={[styles.body, { color: c.text }]}>
                  {bot.configuration?.instructions || "No instructions"}
                </Text>
              </SettingsDisclosure>
              {!!canManage && (
                <Button
                  title="Manage vault"
                  icon="lock-closed"
                  variant="ghost"
                  style={{ justifyContent: "flex-start" }}
                  disabled={readOnly}
                  onPress={() => setVault(true)}
                />
              )}
              {!bot.archived && !!conversation?.messages.length && (
                <Button
                  title={learnFromConversation.label}
                  icon="light-bulb"
                  variant="ghost"
                  style={{ justifyContent: "flex-start" }}
                  multiline
                  disabled={!onLearn}
                  onPress={() => onLearn?.()}
                />
              )}
              {!bot.archived &&
                !!conversation?.messages.length &&
                capabilities.data?.methods.includes("SummarizeBotConversation") && (
                  <Button
                    title={botSummaryCopy.action}
                    icon="document-text"
                    variant="ghost"
                    style={{ justifyContent: "flex-start" }}
                    multiline
                    disabled={readOnly}
                    onPress={() => setSummary(true)}
                  />
                )}
            </SettingsGroup>
            {visible && !readOnly && !bot.archived && !bot.nodeId && (
              <RoomFinishPolicy kind="bot" id={bot.id} onJump={onFinding} />
            )}
            {threadsEnabled && <DelegatedThreadCounts counts={delegatedThreads} />}
            {conversation && <BotSchedules conversation={conversation} readOnly={readOnly} />}
          </>
        )}
      </Sheet>
      {bot && (
        <BotSummarySheet
          key={bot.id}
          bot={bot}
          visible={visible && summary}
          disabled={readOnly}
          onClose={() => setSummary(false)}
        />
      )}
    </>
  );
}

function DelegatedThreadCounts({ counts }: { counts: bots.Bot["delegatedThreads"] }) {
  const c = useColors();
  const type = useTypography();

  return (
    <SettingsGroup title="Delegated threads">
      {[
        { label: "Working", count: counts?.working },
        { label: "Finished", count: counts?.finished },
      ].map(({ label, count }) => (
        <View key={label} style={styles.row}>
          <Text style={[type.chrome, { color: c.text, flex: 1 }]}>{label}</Text>
          <Text style={[type.chrome, { color: c.text, fontVariant: ["tabular-nums"] }]}>
            {count?.toLocaleString() ?? "—"}
          </Text>
        </View>
      ))}
      {!counts && (
        <View style={styles.row}>
          <Text style={[type.chrome, { color: c.muted }]}>Thread status unavailable</Text>
        </View>
      )}
    </SettingsGroup>
  );
}

function BotIdentity({
  bot,
  mascotState,
  readOnly,
  onEdit,
}: {
  bot: bots.Bot;
  mascotState: MascotState;
  readOnly: boolean;
  onEdit: () => void;
}) {
  const c = useColors();

  return (
    <View style={{ alignItems: "center", gap: 8, paddingVertical: 8 }}>
      <BotAvatar bot={bot} size={80} state={mascotState} alive={!readOnly} event={bot.lastMessage?.id} />
      <Text accessibilityRole="header" style={[styles.heading, { color: c.text, textAlign: "center" }]}>
        {bot.configuration?.name}
      </Text>
      <Text style={[styles.meta, { color: c.muted, textAlign: "center" }]}>
        {modelDisplayName(bot.configuration?.model ?? "")}
      </Text>
      <Button title="Edit bot" icon="pencil-square" size="sm" disabled={readOnly} onPress={onEdit} />
    </View>
  );
}
