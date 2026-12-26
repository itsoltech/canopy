import { useState } from "react";
import { router } from "expo-router";
import { Text, View } from "react-native";
import type { ExploreTask } from "@canopy/client-state/discovery/catalog";
import { useAppearance } from "../../state/appearance";
import { useOverview } from "../../state/overview";
import { useOverviewThreads } from "../../state/overview-threads";
import { useDevicePreferences } from "../settings/device-preferences";
import { useOpenSettingsSection } from "../settings/navigation";
import { useSettingsResource } from "../settings/resource";
import { useResumeDraft } from "../new-thread/useResumeDraft";
import { Button, Sheet } from "../../ui/components";
import { ScreenFrame } from "../../ui/ScreenFrame";
import { ScreenScroll } from "../../ui/ScreenScroll";
import { styles, useColors } from "../../ui/theme";
import { Examples, Sample, starters } from "./Examples";
import { useDiscovery } from "./actions";
import { TipMenu } from "./TipMenu";

export function PairExamples() {
  const c = useColors();
  const [task, setTask] = useState<ExploreTask>();

  return (
    <>
      <Examples items={starters} title="Try an example before pairing" select={setTask} />
      {task && (
        <Sheet
          visible
          title={task.title}
          onClose={() => setTask(undefined)}
          footer={<Button title="Back to pairing" onPress={() => setTask(undefined)} variant="primary" />}
        >
          <Sample message={task.message} result={task.result} />
          <Text style={[styles.body, { color: c.muted }]}>
            Pair with your computer to try this with your own notes or files.
          </Text>
        </Sheet>
      )}
    </>
  );
}

export function FirstVisit({ children }: { children: React.ReactNode }) {
  const { threadsEnabled, tipsEnabled } = useAppearance();
  const { view, viewLoaded } = useDevicePreferences();
  const { loaded, projects, lastUsedAgent } = useOverview();
  const hasProject = projects.some((p) => p.kind === "project" && !p.archivedAt);

  if (
    !tipsEnabled ||
    !threadsEnabled ||
    !viewLoaded ||
    view.onboardingSkipped ||
    !loaded ||
    hasProject ||
    lastUsedAgent
  )
    return children;

  return <CheckHistory>{children}</CheckHistory>;
}

function CheckHistory({ children }: { children: React.ReactNode }) {
  const threads = useOverviewThreads();
  const { hasDraft } = useResumeDraft();
  const eligible = !threads.length && !hasDraft;

  const capabilities = useSettingsResource(
    "GetClientCapabilities",
    (api, signal) => api.getClientCapabilities({}, { signal }),
    eligible,
  );

  if (!eligible || !capabilities.data?.offerOnboarding) return children;

  return <Welcome />;
}

function Welcome() {
  const c = useColors();
  const openSettings = useOpenSettingsSection();
  const { setView } = useDevicePreferences();
  const { explore } = useDiscovery();
  const finish = () => setView({ onboardingSkipped: true });

  return (
    <ScreenFrame>
      <ScreenScroll contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }}>
        <View style={{ width: "100%", maxWidth: 540, alignSelf: "center", gap: 18 }}>
          <Text accessibilityRole="header" style={[styles.title, { color: c.text }]}>
            What would you like to try?
          </Text>
          <Text style={[styles.body, { color: c.muted }]}>
            See a sample result, then try it with an agent on your computer.
          </Text>
          <Examples items={starters} select={(task) => explore(task.id)} />
          <Button title="Explore Canopy" icon="light-bulb" onPress={() => explore()} variant="primary" />
          <Button title="Set up Canopy" onPress={() => router.push("/setup")} />
          <View style={{ flexDirection: "row", justifyContent: "center", flexWrap: "wrap", columnGap: 20 }}>
            <Button title="Preview import" onPress={() => openSettings("import")} variant="text" reserveTouchTarget />
            <Button title="Skip introduction" onPress={finish} variant="text" reserveTouchTarget />
            <TipMenu onhide={finish} />
          </View>
        </View>
      </ScreenScroll>
    </ScreenFrame>
  );
}
