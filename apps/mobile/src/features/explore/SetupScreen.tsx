import { Text, View } from "react-native";
import { useAppearance } from "../../state/appearance";
import { ScreenFrame } from "../../ui/ScreenFrame";
import { ScreenScroll } from "../../ui/ScreenScroll";
import { Button, ScreenHeader } from "../../ui/components";
import { styles, useColors } from "../../ui/theme";
import { useOpenSettingsSection } from "../settings/navigation";
import { useAvailability } from "./availability";
import { ChoiceRow } from "./Examples";
import { useDiscovery } from "./actions";

export function SetupScreen() {
  const data = useAvailability(false);
  const c = useColors();
  const openSettings = useOpenSettingsSection();
  const actions = useDiscovery();
  const { threadsEnabled } = useAppearance();
  const worker = data.computers[0];
  const run = data.options(false)[0];
  const projects = data.places.filter((p) => p.kind === "project");
  const computer = run?.worker ?? worker;

  return (
    <ScreenFrame header={<ScreenHeader title="Set up Canopy" />}>
      <ScreenScroll>
        <View style={{ maxWidth: 580, width: "100%", alignSelf: "center", gap: 18 }}>
          <Text style={[styles.body, { color: c.muted }]}>
            Your phone is paired. Choose where the agent works and what it can use.
          </Text>
          <View>
            <ChoiceRow
              icon="computer-desktop"
              title="Computer"
              detail={
                computer
                  ? `“${computer.name}” is online.`
                  : "Connect a computer and keep it online while your agent works."
              }
              onPress={() => openSettings("workers")}
            />
            <ChoiceRow
              icon="sparkles"
              title="Agent"
              detail={
                run
                  ? `${run.model.name} is available.`
                  : data.checked
                    ? "Set up a provider and sign in on your computer."
                    : "Checking available models…"
              }
              onPress={() => openSettings("providers")}
            />
            <ChoiceRow
              icon="folder"
              title="Projects"
              detail={
                projects.length
                  ? projects
                      .map((p) => p.name)
                      .slice(0, 3)
                      .join(", ")
                  : "Optional. Add a directory to work with its files."
              }
              onPress={() => openSettings("projects")}
            />
            <ChoiceRow
              icon="arrow-down-tray"
              title="Preview import"
              detail="Choose previous work and skills to bring into Canopy."
              onPress={() => openSettings("import")}
            />
            <ChoiceRow
              icon="lock-closed"
              title="Tool accounts"
              detail="Choose which projects can use email, Slack and other services."
              onPress={() => openSettings("connectors", { topic: "accounts" })}
            />
          </View>
          {threadsEnabled ? (
            <Button title="Try a sample task" variant="primary" onPress={() => actions.explore("email")} />
          ) : (
            <Button title="Set up a bot" variant="primary" onPress={() => actions.bot()} />
          )}
        </View>
      </ScreenScroll>
    </ScreenFrame>
  );
}
