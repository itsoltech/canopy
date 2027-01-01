import { useState } from "react";
import { Text, View } from "react-native";
import { confirm } from "../../ui/Confirm";
import { useOpenSettingsSection } from "../settings/navigation";
import type { bots } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { Button, Notice } from "../../ui/components";
import { styles, useColors } from "../../ui/theme";
import { ConnectorList, useConnectors } from "../connectors/Connectors";
import { ItemComputerMove } from "../settings/ItemComputerMove";
import { BotFormSection } from "./BotFormSection";
import { BotMessengers } from "./BotMessengers";
import { useDeleteBot } from "./useDeleteBot";

export function BotSettingsExtras({
  bot,
  onClose,
  disabled,
  managementAction,
  onManagementAction,
}: {
  bot: bots.Bot;
  onClose: () => void;
  disabled: boolean;
  managementAction: "archive" | "delete" | undefined;
  onManagementAction: (action: "archive" | "delete" | undefined) => void;
}) {
  const { client } = useSession();
  const deleteBot = useDeleteBot();
  const [error, setError] = useState("");
  const [moving, setMoving] = useState(false);

  const managing = !!managementAction;

  async function act(action: "archive" | "delete") {
    if (!client || disabled || managing) return;
    onManagementAction(action);
    setError("");

    try {
      if (action === "delete") await deleteBot(bot.id);
      else if (bot.archived) await client.api.unarchiveBot({ botId: bot.id });
      else await client.api.archiveBot({ botId: bot.id });
      onClose();
    } catch {
      const verb = action === "archive" && bot.archived ? "unarchive" : action;
      setError(`Could not ${verb} this bot. Try again.`);
    } finally {
      onManagementAction(undefined);
    }
  }

  return (
    <>
      <BotFormSection title="Connections" disabled={managing}>
        <BotConnections botId={bot.id} onClose={onClose} disabled={disabled || managing} />
      </BotFormSection>
      <BotFormSection title="Messengers" disabled={managing}>
        <BotMessengers bot={bot} onClose={onClose} disabled={disabled || managing} />
      </BotFormSection>
      <BotFormSection title="Manage bot" disabled={managing}>
        <View style={{ gap: 12 }}>
          {!bot.nodeId && (
            <Button title="Move to a computer" disabled={disabled || managing} onPress={() => setMoving(true)} />
          )}
          {moving && <ItemComputerMove item={{ kind: "bot", id: bot.id }} onClose={() => setMoving(false)} />}
          <Button
            title={bot.archived ? "Unarchive bot" : "Archive bot"}
            busy={managementAction === "archive"}
            disabled={disabled || managing}
            onPress={() => void act("archive")}
          />
          <Button
            variant="danger"
            title="Delete bot…"
            busy={managementAction === "delete"}
            disabled={disabled || managing}
            onPress={() =>
              confirm({
                title: "Delete bot?",
                description: `This deletes “${bot.configuration?.name || "Bot"}” and its conversation. You cannot undo this.`,
                confirm: "Delete bot",
                action: () => void act("delete"),
              })
            }
          />
          {error ? <Notice error>{error}</Notice> : null}
        </View>
      </BotFormSection>
    </>
  );
}

function BotConnections({ botId, onClose, disabled }: { botId: string; onClose: () => void; disabled: boolean }) {
  const c = useColors();
  const openSettingsSection = useOpenSettingsSection();
  const { list, error: connectionsError } = useConnectors(undefined, botId);

  return (
    <View style={{ gap: 12 }}>
      {list ? (
        list.accounts.length ? (
          <ConnectorList list={list} />
        ) : (
          <Text style={[styles.meta, { color: c.muted }]}>No accounts are granted to this bot yet.</Text>
        )
      ) : (
        <Text style={[styles.meta, { color: c.muted }]}>Loading connections…</Text>
      )}
      {connectionsError ? <Notice error>{connectionsError}</Notice> : null}
      {list?.accounts.some((account) => account.connectorType === "github_repository") && (
        <Button
          title="Manage GitHub access"
          disabled={disabled}
          onPress={() => {
            onClose();
            openSettingsSection("github");
          }}
        />
      )}
      <Button
        title="Manage connector access"
        disabled={disabled}
        onPress={() => {
          onClose();
          openSettingsSection("connectors");
        }}
      />
    </View>
  );
}
