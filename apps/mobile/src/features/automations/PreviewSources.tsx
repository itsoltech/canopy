import { useCallback, useState } from "react";
import { StyleSheet, View } from "react-native";
import { getDocumentAsync } from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import {
  eventJson,
  jsonLimit,
  parseEvent,
  parseSamples,
  sampleDetail,
  sampleLabel,
} from "@canopy/domain/automation-testing";
import type { FlowEvent, Trigger } from "@canopy/domain/automations";
import { Button, Field, Notice, Sheet } from "../../ui/components";
import { PickerRow } from "../../ui/Picker";
import { useTypography } from "../../ui/theme";
import type { SettingsApi } from "../settings/resource";
import { usePreviewRead } from "./preview-data";

interface SourceProps {
  onClose: () => void;
  onApply: (value: FlowEvent) => void;
}

async function pickFile() {
  const result = await getDocumentAsync({ type: ["application/json", "text/plain"], copyToCacheDirectory: true });
  const picked = result.assets?.[0];

  if (!picked) return;
  const file = new File(picked.uri);

  try {
    // At most three UTF-8 bytes per UTF-16 code unit. parseEvent checks the decoded length.
    const error = "Choose a JSON file with up to 65,536 characters.";

    if (file.size > jsonLimit * 3 + 3) return { error };
    const text = (await file.text()).replace(/^\uFEFF/, "");

    return text.length > jsonLimit ? { error } : { text };
  } finally {
    try {
      if (file.uri.startsWith(Paths.cache.uri)) file.delete();
    } catch {
      // The OS may have evicted the picker copy already.
    }
  }
}

export function ImportSheet({
  trigger,
  values,
  onClose,
  onApply,
}: SourceProps & { trigger: Trigger; values: FlowEvent }) {
  const type = useTypography();
  const [json, setJson] = useState(() => eventJson(trigger, values));
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");

  function change(text: string) {
    setJson(text);
    setError("");
  }

  async function choose() {
    setReading(true);

    try {
      const file = await pickFile();

      if (file?.error) setError(file.error);
      else if (file?.text !== undefined) change(file.text);
    } catch {
      setError("Canopy couldn’t read this file. Choose another file or paste the JSON.");
    } finally {
      setReading(false);
    }
  }

  function apply() {
    try {
      onApply(parseEvent(trigger, json));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Check the JSON and try again.");
    }
  }

  return (
    <Sheet
      visible
      title="Import JSON"
      onClose={onClose}
      footer={<Button title="Apply JSON" variant="primary" disabled={reading || !json.trim()} onPress={apply} />}
    >
      <Notice>Paste one JSON object or choose a file. Missing inputs stay blank.</Notice>
      <View style={layout.actions}>
        <Button title="Choose file" busy={reading} onPress={() => void choose()} />
        <Button title="Clear" variant="text" disabled={reading || !json} onPress={() => change("")} />
      </View>
      <Field
        label="Event JSON"
        value={json}
        onChangeText={change}
        maxLength={jsonLimit + 1}
        editable={!reading}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        multiline
        style={[type.mono, layout.editor]}
      />
      {!!error && <Notice error>{error}</Notice>}
    </Sheet>
  );
}

type ProjectTrigger = Extract<Trigger, { projectId: string }>;

export function SampleSheet({ trigger, onClose, onApply }: SourceProps & { trigger: ProjectTrigger }) {
  const load = useCallback(
    async (api: SettingsApi, signal: AbortSignal) => {
      const response = await api.listAutomationSamples(
        { triggerJson: JSON.stringify(trigger) },
        { signal, timeoutMs: 40_000 },
      );

      return parseSamples(trigger, response.eventsJson);
    },
    [trigger],
  );

  const { data, error, refresh } = usePreviewRead(
    load,
    "Canopy couldn’t load records. Check the project and its connections.",
  );

  const noun = { issue: "an issue", pull: "a pull request", thread: "a thread" }[trigger.kind];

  return (
    <Sheet visible title={"Choose " + noun} onClose={onClose}>
      <Notice>Preview uses current project data and simulates the trigger event.</Notice>
      {error ? (
        <Notice error>{error}</Notice>
      ) : !data ? (
        <Notice>Loading records…</Notice>
      ) : !data.rows.length && !data.skipped ? (
        <Notice>No records found</Notice>
      ) : (
        <View>
          {data.skipped && (
            <Notice>Canopy skipped unsupported records. Use JSON to enter their fields manually.</Notice>
          )}
          {data.rows.map((event, index) => (
            <PickerRow
              key={index}
              selected={false}
              checkable={false}
              onPress={() => onApply(event)}
              option={{
                label: sampleLabel(event),
                value: index,
                wrapLabel: true,
                description: sampleDetail(event),
              }}
            />
          ))}
        </View>
      )}
      {(!!error || !!data) && <Button title="Refresh" icon="arrow-path" onPress={refresh} />}
    </Sheet>
  );
}

const layout = StyleSheet.create({
  actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12 },
  editor: { height: 210 },
});
