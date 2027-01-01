import { View } from "react-native";
import type { connectors } from "@canopy/contracts";
import { matchesTaskConnector } from "@canopy/client-state/discovery/task-access";
import { useAppearance } from "../../state/appearance";
import { Button } from "../../ui/components";
import { useDiscovery } from "../explore/actions";
import { SettingsGroup, SettingsRow } from "./SettingsGroup";
import { SettingsSkeletonRows } from "./SettingsSkeleton";
import { useOpenSettingsSection } from "./navigation";
import { useSetupTask } from "./ConnectorTask";

type Props = {
  types: connectors.ConnectorType[];
  accounts: connectors.ConnectorAccount[];
  onAdd: (type: connectors.ConnectorType) => void;
  onMessaging?: () => void;
};

export function ConnectorOptions({ types, accounts, onAdd, onMessaging }: Props) {
  const task = useSetupTask();
  const { tipsEnabled } = useAppearance();
  const openSettings = useOpenSettingsSection();
  const slack = types.find((entry) => entry.id === "slack");
  const others = types.filter((entry) => entry.id !== "github_repository" && entry.id !== "slack");
  const service = task?.connector;
  const linked = service && accounts.some((entry) => matchesTaskConnector(service, entry.connectorType));
  const providers = service ? types.filter((entry) => matchesTaskConnector(service, entry.id)) : [];

  const prompt =
    task?.id === "message-check"
      ? "Choose the accounts for your message check. Each account has its own project access."
      : service && !linked && providers.length
        ? service === "mail"
          ? `Choose ${providers.map((provider) => provider.name).join(" or ")} for your inbox.`
          : "Choose Connect Slack User to read channels as yourself."
        : undefined;

  function connectGitHub() {
    if (task) openSettings("github", { topic: "connect", fromTask: task.id });
    else openSettings("github", { topic: "connect" });
  }

  return (
    <SettingsGroup title="Add an account" description={prompt}>
      <SettingsSkeletonRows controls />
      {slack && (
        <SettingsRow
          title="Connect Slack User"
          description={
            tipsEnabled
              ? "Ask for channel summaries. Agents with access can read and send messages as you."
              : "Agents with access can read and send messages as you."
          }
          onPress={() => onAdd(slack)}
        />
      )}
      {onMessaging && (
        <SettingsRow
          title="Set up Slack Bot"
          description="Your bot replies in Slack under its own name."
          onPress={onMessaging}
        />
      )}
      {!!others.length && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {others.map((entry) => (
            <Button
              key={entry.id}
              size="sm"
              title={entry.name}
              onPress={() => (entry.id === "github" ? connectGitHub() : onAdd(entry))}
            />
          ))}
        </View>
      )}
    </SettingsGroup>
  );
}

export function ConnectorEmpty({ types }: { types: readonly connectors.ConnectorType[] }) {
  const task = useSetupTask();
  const discovery = useDiscovery();
  const { tipsEnabled } = useAppearance();

  if (!tipsEnabled && !task) return <SettingsRow title="No tool accounts yet" />;

  const example = task
    ? undefined
    : types.some((type) => type.id === "slack")
      ? "slack-summary"
      : types.some((type) => matchesTaskConnector("mail", type.id))
        ? "inbox"
        : undefined;

  return (
    <SettingsRow
      title="No tool accounts yet"
      description={
        example === "slack-summary"
          ? "Find yesterday’s decisions and open questions in a Slack channel."
          : example === "inbox"
            ? "Find messages that need your reply and check their deadlines."
            : "Connect an account, then open it to choose who can use it."
      }
      inlineControl="wrap"
      control={example && <Button title="View example" onPress={() => discovery.explore(example)} />}
    />
  );
}
