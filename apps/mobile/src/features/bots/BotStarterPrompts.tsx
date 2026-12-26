import { useLocalSearchParams } from "expo-router";
import { useState, useSyncExternalStore, type ReactElement } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useAppearance } from "../../state/appearance";
import { Button } from "../../ui/components";
import { styles, useColors } from "../../ui/theme";
import { DiscoveryHint } from "../explore/DiscoveryHint";
import { TipMenu } from "../explore/TipMenu";
import { useOpenSettingsSection } from "../settings/navigation";
import { useSettingsCatalog } from "../settings/section-catalog";
import { accountSection, botStarter, type BotStarter } from "./bot-starters";
import type { BotConversationState } from "./BotChatScreen";
import type { BotComposerState } from "./composer-state";

function emptyDraft(state: BotComposerState) {
  const { text, mentions, quotes } = state.value.current;

  return (
    state.sync.loaded &&
    !state.sending &&
    !state.sync.error &&
    !state.sync.conflict &&
    !text &&
    !mentions.length &&
    !quotes?.length &&
    !state.files.current.length
  );
}

interface Props extends Pick<BotConversationState, "composerState" | "composerBridge"> {
  expand: () => void;
  children: ReactElement;
}

export function BotStarterPrompts({ children, ...props }: Props) {
  const params = useLocalSearchParams<{ starter?: string }>();
  const starter = botStarter(params.starter ?? null);
  const { tipsEnabled } = useAppearance();
  const [hidden, setHidden] = useState(false);

  if (!starter || !tipsEnabled || hidden) return children;

  return <StarterExamples {...props} starter={starter} onhide={() => setHidden(true)} />;
}

/** Subscribe only to draft eligibility while this empty chat can show suggestions. */
function StarterExamples({
  composerState,
  composerBridge,
  expand,
  starter,
  onhide,
}: Omit<Props, "children"> & { starter: BotStarter; onhide: () => void }) {
  const c = useColors();
  const empty = useSyncExternalStore(composerState.subscribe, () => emptyDraft(composerState));

  if (!empty) return null;

  function insert(example: string) {
    if (!emptyDraft(composerState) || !composerBridge.current) return;
    composerBridge.current.appendPrompt(example);
    expand();
  }

  return (
    <View style={layout.examples}>
      <DiscoveryHint stage={3} text="Choose a message, then edit it before you send it." />
      <View style={styles.row}>
        <Text accessibilityRole="header" style={[styles.label, { color: c.text, flex: 1 }]}>
          Draft a first message
        </Text>
        <TipMenu onhide={onhide} />
      </View>
      {starter.examples.map((example) => (
        <Button
          key={example}
          title={example}
          hint="Adds this example to your draft."
          multiline
          reserveTouchTarget
          onPress={() => insert(example)}
        />
      ))}
      <ManageAccess starter={starter} />
    </View>
  );
}

function ManageAccess({ starter }: { starter: BotStarter }) {
  const settings = useSettingsCatalog();
  const openSettings = useOpenSettingsSection();
  const section = accountSection(starter);
  const href = `/settings/${section}`;

  if (settings.error || settings.waitingFor(href) || !settings.available.some((item) => item.href === href))
    return null;

  return (
    <Button
      variant="text"
      title={section === "github" ? "Manage GitHub access" : "Manage connector access"}
      hint={`Opens access settings for ${starter.accounts}.`}
      multiline
      reserveTouchTarget
      onPress={() => openSettings(section)}
    />
  );
}

const layout = StyleSheet.create({
  examples: { gap: 8, maxWidth: 560, width: "100%", alignSelf: "center", paddingVertical: 8 },
});
