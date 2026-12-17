import { PersonalVaultSheet } from "../vault/PersonalVaultSheet";
import { RoomFinishPolicy } from "../bot-rooms/RoomFinishPolicy";
import { Text, View } from "react-native";
import { useState } from "react";
import type { bots } from "@canopy/contracts";
import type { MascotState } from "@canopy/ui/mascot-expression";
import { modelDisplayName } from "@canopy/domain/model-name";
import { botSummaryCopy, learnFromConversation } from "@canopy/domain/bot-chat";
import { router } from "expo-router";
import { BotDelegatedThreads } from "./BotDelegatedThreads";
import { BotRoutineHistory } from "./BotRoutineHistory";
import { Button, IconButton, Sheet } from "../../ui/components";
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
  approvals: readonly bots.BotApproval[];
  activity: string | undefined;
  onCreate: (() => void) | undefined;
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
  activity,
  approvals,
  onCreate,
  visible,
  onClose,
  selectedRule = "",
  readOnly = true,
  onReveal,
  onFinding,
  onLearn,
}: BotDetailProps) {
  const { threadsEnabled } = useAppearance();
  const settingsBot = conversation?.bot;
  const [routineId, setRoutineId] = useState("");
  const routine = routineId && conversation?.routines.find((item) => item.id === routineId);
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

  const history = settingsBot && routine && (
    <BotRoutineHistory botId={settingsBot.id} routine={routine} onBack={() => setRoutineId("")} />
  );

  return (
    <>
      <Sheet
        title={history ? "Run history" : "Bot details"}
        visible={visible && !summary}
        scroll={!history}
        onClose={() => {
          setRoutineId("");
          onClose();
        }}
      >
        {history ||
          (bot && (
            <>
              <BotIdentity
                bot={bot}
                mascotState={mascotState}
                activity={activity}
                readOnly={readOnly || !conversation}
                onEdit={() => setSettings(true)}
              />
              {onReveal && <BotWaitingCards approvals={approvals} onReveal={onReveal} />}
              {visible && !summary && threadsEnabled && (
                <BotDelegatedThreads
                  botId={bot.id}
                  counts={delegatedThreads}
                  available={!!capabilities.data?.methods.includes("ListBotDelegatedThreads")}
                  onOpen={(id) => {
                    onClose();
                    router.push({ pathname: "/thread/[id]", params: { id } });
                  }}
                />
              )}
              {conversation && (
                <BotSchedules
                  conversation={conversation}
                  readOnly={readOnly}
                  onCreate={onCreate}
                  onHistory={capabilities.data?.methods.includes("ListBotRoutineRuns") ? setRoutineId : undefined}
                />
              )}
              <ConversationActions
                bot={bot}
                readOnly={readOnly}
                hasMessages={!!conversation?.messages.length}
                onVault={canManage ? () => setVault(true) : undefined}
                onLearn={onLearn}
                onSummary={
                  capabilities.data?.methods.includes("SummarizeBotConversation") ? () => setSummary(true) : undefined
                }
              />
              {visible && !readOnly && !bot.archived && !bot.nodeId && (
                <RoomFinishPolicy kind="bot" id={bot.id} onJump={onFinding} />
              )}
            </>
          ))}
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

function BotIdentity({
  bot,
  mascotState,
  activity,
  readOnly,
  onEdit,
}: {
  bot: bots.Bot;
  mascotState: MascotState;
  activity: string | undefined;
  readOnly: boolean;
  onEdit: () => void;
}) {
  const c = useColors();

  const type = useTypography();

  return (
    <View style={styles.row}>
      <BotAvatar bot={bot} size={44} state={mascotState} alive={!readOnly} event={bot.lastMessage?.id} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text accessibilityRole="header" style={[styles.label, { color: c.text }]}>
          {bot.configuration?.name}
        </Text>
        <Text style={[type.meta, { color: c.muted }]}>{modelDisplayName(bot.configuration?.model ?? "")}</Text>
        {!!activity && <Text style={[type.meta, { color: c.working.text }]}>{activity}</Text>}
      </View>
      <IconButton label="Edit bot" icon="pencil-square" disabled={readOnly} onPress={onEdit} />
    </View>
  );
}

function ConversationActions({
  bot,
  readOnly,
  hasMessages,
  onVault,
  onLearn,
  onSummary,
}: {
  bot: bots.Bot;
  readOnly: boolean;
  hasMessages: boolean;
  onVault: (() => void) | undefined;
  onLearn: (() => void) | undefined;
  onSummary: (() => void) | undefined;
}) {
  const c = useColors();

  return (
    <SettingsGroup title="Conversation">
      <SettingsDisclosure title="Instructions">
        <Text selectable style={[styles.body, { color: c.text }]}>
          {bot.configuration?.instructions || "No instructions"}
        </Text>
      </SettingsDisclosure>
      {onVault && (
        <Button
          title="Manage vault"
          icon="lock-closed"
          variant="ghost"
          style={{ justifyContent: "flex-start" }}
          disabled={readOnly}
          onPress={onVault}
        />
      )}
      {!bot.archived && hasMessages && (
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
      {!bot.archived && hasMessages && onSummary && (
        <Button
          title={botSummaryCopy.action}
          icon="document-text"
          variant="ghost"
          style={{ justifyContent: "flex-start" }}
          multiline
          disabled={readOnly}
          onPress={onSummary}
        />
      )}
    </SettingsGroup>
  );
}
