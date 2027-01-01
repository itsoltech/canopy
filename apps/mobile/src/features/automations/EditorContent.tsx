import type { PreviewPath } from "./graph/geometry";
import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import type { ui } from "@canopy/contracts";
import { Button, Field } from "../../ui/components";
import { KeyboardViewport } from "../../ui/KeyboardViewport";
import { useContentStyleInsets } from "../../ui/ScreenFrame";
import { SettingToggle } from "../settings/SettingsGroup";
import { Steps, type Controls } from "./Steps";
import { WorkflowGraph } from "./graph/WorkflowGraph";
import { History } from "./History";
import { Preview } from "./Preview";
import { WorkflowHint } from "./WorkflowHint";
import { arrange, move } from "./workflow-graph";

export type Tab = "steps" | "graph" | "preview" | "runs";

type Props = {
  tab: Tab;
  controls: Controls;
  selected: string;
  name: string;
  enabled: boolean;
  onName: (name: string) => void;
  onEnabled: (enabled: boolean) => void;
  item?: ui.Automation;
  refresh: () => void;
  refreshing: boolean;
};

export function EditorContent({ tab, ...props }: Props) {
  const insets = useContentStyleInsets();

  return (
    <KeyboardViewport style={{ paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }}>
      <Panel tab={tab} {...props} />
    </KeyboardViewport>
  );
}

function Panel({ tab, controls, selected, name, enabled, onName, onEnabled, item, refresh, refreshing }: Props) {
  const [path, setPath] = useState<PreviewPath>([]);
  const { flow, trigger, change, edit } = controls;

  return (
    <>
      {(tab === "graph" || tab === "preview") && (
        <View key={tab} style={{ flex: tab === "preview" ? 0.6 : 1 }}>
          <WorkflowGraph
            flow={flow}
            selected={tab === "preview" ? "" : selected}
            onSelect={edit}
            onMove={(id, x, y) => change(move(flow, id, x, y))}
            path={tab === "preview" ? path : undefined}
          />
        </View>
      )}
      {tab === "graph" ? (
        <View style={layout.toolbar}>
          <Button size="sm" title="Arrange steps" icon="git-fork" onPress={() => change(arrange(flow))} />
        </View>
      ) : tab !== "preview" ? (
        <ScrollView
          key={tab}
          style={{ flex: 1 }}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={layout.form}
        >
          {tab === "steps" && (
            <>
              <WorkflowHint flow={flow} name={name} enabled={enabled} />
              <Field label="Workflow name" value={name} onChangeText={onName} maxLength={100} />
              <SettingToggle
                title="Enable workflow"
                description={enabled ? "Enabled after saving." : "Paused after saving."}
                value={enabled}
                onChange={onEnabled}
              />
              <Steps controls={controls} />
            </>
          )}
          {tab === "runs" && item && <History item={item} refresh={refresh} refreshing={refreshing} />}
        </ScrollView>
      ) : null}
      <Preview
        key={JSON.stringify(trigger)}
        name={name}
        enabled={enabled}
        visible={tab === "preview"}
        automationId={item?.id}
        flow={flow}
        trigger={trigger}
        onPath={setPath}
        formStyle={layout.form}
      />
    </>
  );
}

const layout = StyleSheet.create({
  toolbar: { padding: 12, alignItems: "center" },
  form: {
    width: "100%",
    maxWidth: 680,
    alignSelf: "center",
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 24,
    gap: 12,
  },
});
