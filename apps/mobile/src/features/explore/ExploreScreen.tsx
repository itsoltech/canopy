import { useState } from "react";
import { PickerSheet } from "../../ui/Picker";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { useLocalSearchParams } from "expo-router";
import { Text, View } from "react-native";
import { findTask } from "@canopy/client-state/discovery/catalog";
import { Button, IconButton, ScreenHeader } from "../../ui/components";
import { ScreenFrame } from "../../ui/ScreenFrame";
import { ScreenScroll } from "../../ui/ScreenScroll";
import { KeyboardViewport } from "../../ui/KeyboardViewport";
import { styles, useColors } from "../../ui/theme";
import { useDevicePreferences } from "../settings/device-preferences";
import { useAppearance } from "../../state/appearance";
import { useDiscovery, useDiscoveryEntry } from "./actions";
import { Library } from "./Library";
import { AskCanopy } from "./AskCanopy";
import { MessageCheck } from "./MessageCheck";
import { TaskDetail } from "./TaskDetail";

export function ExploreScreen() {
  const { discovery } = useLocalSearchParams<{ discovery?: string }>();
  const entry = useDiscoveryEntry();
  const { tipsEnabled } = useAppearance();
  const { explore } = useDiscovery();
  const c = useColors();
  const input = entry?.kind === "library" ? entry.input : undefined;
  const task = input?.task ? findTask(input.task) : undefined;
  const expired = !!discovery && !entry;
  const ask = entry?.kind === "ask";
  const plan = entry?.kind === "plan";
  const title = ask ? "Ask about Canopy" : plan ? "Plan a message check" : task ? "Example" : "Explore Canopy";

  return (
    <ScreenFrame
      header={
        <ScreenHeader
          title={title}
          right={task ? <Favorite id={task.id} /> : tipsEnabled && !ask && !plan ? <LibraryMenu /> : undefined}
        />
      }
    >
      <KeyboardViewport>
        <ScreenScroll keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          <View style={{ maxWidth: 640, width: "100%", alignSelf: "center", gap: 18 }}>
            {expired ? (
              <>
                <Text style={[styles.body, { color: c.text }]}>
                  This request is no longer available. Choose an example or enter your question again.
                </Text>
                <Button title="Explore Canopy" onPress={() => explore()} />
              </>
            ) : ask ? (
              <AskCanopy {...entry.input} />
            ) : plan ? (
              <MessageCheck {...entry.input} />
            ) : task ? (
              <TaskDetail task={task} projectId={input?.projectId} own={input?.own} />
            ) : (
              <Library projectId={input?.projectId} />
            )}
          </View>
        </ScreenScroll>
      </KeyboardViewport>
    </ScreenFrame>
  );
}

function Favorite({ id }: { id: string }) {
  const c = useColors();
  const { view, setView } = useDevicePreferences();
  const favorites = view.favoriteExamples;
  const saved = favorites.includes(id);

  return (
    <IconButton
      icon="star"
      variant={saved ? "secondary" : "ghost"}
      color={saved ? c.accent : c.icon}
      label={saved ? "Remove from favorites" : "Add to favorites"}
      onPress={() =>
        setView({ favoriteExamples: saved ? favorites.filter((item) => item !== id) : [id, ...favorites] })
      }
    />
  );
}

function LibraryMenu() {
  const { view, setView } = useDevicePreferences();
  const [open, setOpen] = useState(false);
  const anchor = usePickerAnchor();
  const title = view.showExplore ? "Hide Explore shortcut" : "Show Explore shortcut";

  return (
    <>
      <IconButton ref={anchor} label="Explore options" icon="ellipsis-horizontal" onPress={() => setOpen(true)} />
      <PickerSheet
        title="Explore options"
        visible={open}
        anchor={anchor}
        onClose={() => setOpen(false)}
        sections={[{ options: [{ label: title, value: "toggle" }] }]}
        onSelect={() => setView({ showExplore: !view.showExplore })}
      />
    </>
  );
}
