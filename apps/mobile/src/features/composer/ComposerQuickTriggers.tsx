import { useContext } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { font, styles, useColors, useTypography } from "../../ui/theme";
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
} from "react-native-reanimated";
import { useTween, motion } from "../../ui/motion";
import { composerShortcutHeight } from "./geometry";
import { startsWithShellCommand } from "../threads/sandbox";
import { ComposerLayoutMotion } from "./ComposerCoverage";
import { useComposerMotion } from "./ComposerFold";
import type { MessageDraft } from "./useMessageDraft";

type TriggerActions = Pick<MessageDraft, "startTrigger" | "findReference" | "startShell">;

export function canStartShellInDraft(message: MessageDraft) {
  const { text, mentions, quotes } = message.value;

  return !text.trim() && !mentions.length && !quotes?.length && !message.files.files.length;
}

const gutter = 12;
const shortcutGap = 4;

/** The focused lane keeps its height when suggestions cover it. */
export function ComposerKeyboardTriggers({
  message,
  roles,
  shell,
  disabled,
  idle = false,
}: {
  message: MessageDraft;
  roles: boolean;
  shell: boolean;
  disabled: boolean;
  idle?: boolean;
}) {
  const { focused, constrained, progress, holding } = useComposerMotion();
  const { motion: layoutMotion, suggestionsOpen } = useContext(ComposerLayoutMotion) ?? {};

  const active =
    (idle || focused) && !constrained && !disabled && !holding && !startsWithShellCommand(message.value.text);

  const covered = active && focused && Boolean(message.trigger && suggestionsOpen);
  const shown = active && !covered;
  const height = useSharedValue(composerShortcutHeight);
  const expansion = useTween(active ? 1 : 0, { duration: motion.quick });
  const uncovered = useTween(covered ? 0 : 1, { duration: motion.quick });

  const extent = useDerivedValue(() => Math.min(progress.get(), expansion.get()));
  const laneHeight = useDerivedValue(() => (height.get() + shortcutGap) * extent.get());

  const lane = useAnimatedStyle(() => ({
    height: laneHeight.get(),
    opacity: extent.get() * uncovered.get(),
  }));

  useAnimatedReaction(
    () => laneHeight.get(),
    (next, previous) => {
      if (layoutMotion && next !== previous) layoutMotion.set(layoutMotion.get() + 1);
    },
  );

  return (
    <Animated.View
      pointerEvents={shown ? "auto" : "none"}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? "auto" : "no-hide-descendants"}
      style={[{ marginHorizontal: -gutter, overflow: "hidden" }, lane]}
    >
      <View
        onLayout={(event) => height.set(event.nativeEvent.layout.height)}
        style={{ position: "absolute", bottom: shortcutGap, left: 0, right: 0 }}
      >
        <ComposerQuickTriggers message={message} roles={roles} canShell={shell && canStartShellInDraft(message)} />
      </View>
    </Animated.View>
  );
}

interface TriggerItem {
  readonly symbol: string;
  readonly label: string;
  readonly hint?: string;
  readonly onPress: () => void;
}

function buildTriggers(message: TriggerActions, roles: boolean, canShell: boolean): TriggerItem[] {
  return [
    {
      symbol: "@",
      label: roles ? "Mention roles or files" : "Mention files",
      onPress: () => message.startTrigger("@"),
    },
    {
      symbol: "#",
      label: "Find references",
      hint: "Search for issues, pull requests or threads.",
      onPress: message.findReference,
    },
    { symbol: "/", label: "Insert command", onPress: () => message.startTrigger("/") },
    { symbol: "$", label: "Insert skill", onPress: () => message.startTrigger("$") },
    ...(canShell ? [{ symbol: "!", label: "Start shell command", onPress: message.startShell }] : []),
  ];
}

function ComposerQuickTriggers({
  message,
  roles,
  canShell,
}: {
  message: TriggerActions;
  roles: boolean;
  canShell: boolean;
}) {
  const c = useColors();
  const type = useTypography();
  const triggers = buildTriggers(message, roles, canShell);

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
      contentContainerStyle={{ gap: 6, paddingHorizontal: gutter }}
    >
      {triggers.map((item) => (
        <Pressable
          key={item.symbol}
          accessibilityRole="button"
          accessibilityLabel={item.label}
          accessibilityHint={item.hint}
          onPress={item.onPress}
          style={{ minHeight: composerShortcutHeight, justifyContent: "center" }}
        >
          {({ pressed }) => (
            <View
              style={[
                styles.row,
                {
                  minHeight: 32,
                  paddingHorizontal: 10,
                  gap: 5,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: c.ring,
                  backgroundColor: pressed ? c.inset : c.surface,
                },
              ]}
            >
              <Text style={[type.mono, { color: c.accent }]}>{item.symbol}</Text>
              <Text style={[styles.meta, { fontFamily: font.medium, color: c.soft }]}>{item.label}</Text>
            </View>
          )}
        </Pressable>
      ))}
    </ScrollView>
  );
}
