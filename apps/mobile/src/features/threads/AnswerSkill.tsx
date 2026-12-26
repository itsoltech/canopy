import { useState } from "react";
import { hasCredentials } from "@canopy/client-state/discovery/reuse-message";
import { skillDocument, skillFields } from "@canopy/client-state/discovery/thread-skill";
import { Button, Field, Notice, Sheet } from "../../ui/components";
import { toast } from "../../ui/Toast";
import { useSettingsResource } from "../settings/resource";

export function DraftSkill({
  suggestFormat,
  ask,
  close,
}: {
  suggestFormat?: boolean;
  ask: (focus: string) => void;
  close: () => void;
}) {
  const [focus, setFocus] = useState(suggestFormat ? "the format and steps in the last reply" : "");
  const invalid = hasCredentials(focus);

  return (
    <Sheet
      visible
      title="Draft a skill"
      onClose={close}
      footer={<Button title="Ask agent" variant="primary" disabled={invalid} onPress={() => ask(focus.trim())} />}
    >
      <Notice>
        Ask this agent to draft instructions from this thread in read-only mode. Choose Review skill under the reply to
        edit it before saving.
      </Notice>
      <Field
        label="What to focus on (optional)"
        value={focus}
        onChangeText={setFocus}
        placeholder="Checking invoices"
      />
      {invalid && <Notice error>Remove credentials before continuing.</Notice>}
    </Sheet>
  );
}

export function ReviewSkill({ answer, close }: { answer: string; close: () => void }) {
  const resource = useSettingsResource("GetAgentEnvironment", (api, signal) => api.getAgentEnvironment({}, { signal }));
  const [fields, setFields] = useState(() => skillFields(answer));
  const { name, description, instructions } = fields;
  const snapshot = resource.data;
  const invalid = !!name && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name);
  const taken = snapshot?.skills.some((skill) => skill.name === name);
  const sensitive = hasCredentials([name, description, instructions].join("\n"));

  const ready = !!(
    snapshot &&
    !resource.loading &&
    name &&
    !invalid &&
    !taken &&
    !sensitive &&
    description.trim() &&
    instructions.trim()
  );

  function save() {
    if (!ready || !snapshot || resource.busy) return;
    void resource
      .run((api) =>
        api.saveLibrarySkill({
          skill: { name, platformHome: true, selector: {}, harnesses: [] },
          files: [skillDocument(name, description, instructions)],
          expectedRevision: snapshot.revision,
        }),
      )
      .then((saved) => {
        if (saved) {
          close();
          toast("Saved to the skill library");
        }
      });
  }

  return (
    <Sheet
      visible
      title="Review skill"
      onClose={() => {
        if (!resource.busy) close();
      }}
      footer={<Button title="Save skill" variant="primary" disabled={!ready} busy={resource.busy} onPress={save} />}
    >
      <Notice>
        Remove private details before saving. Linked computers share the library. You can install the skill later.
      </Notice>
      <Field
        label="Skill name"
        value={name}
        onChangeText={(name) => setFields({ ...fields, name })}
        editable={!resource.busy}
        maxLength={64}
        placeholder="check-invoices"
        autoCapitalize="none"
        autoCorrect={false}
      />
      {invalid ? (
        <Notice error>Use lowercase letters, numbers and single hyphens between words.</Notice>
      ) : taken ? (
        <Notice error>Choose a name that isn’t already in the library.</Notice>
      ) : null}
      <Field
        label="When to use it"
        value={description}
        onChangeText={(description) => setFields({ ...fields, description })}
        editable={!resource.busy}
        maxLength={1024}
        multiline
        submitBehavior="newline"
        returnKeyType="default"
      />
      <Field
        label="Instructions"
        value={instructions}
        onChangeText={(instructions) => setFields({ ...fields, instructions })}
        editable={!resource.busy}
        multiline
        submitBehavior="newline"
        returnKeyType="default"
        style={{ minHeight: 144, textAlignVertical: "top" }}
      />
      {sensitive && <Notice error>Remove credentials before saving.</Notice>}
      {resource.initialLoading && <Notice>Loading the skill library…</Notice>}
      {!!resource.error && (
        <>
          <Notice error>{resource.error}</Notice>
          {!snapshot && <Button title="Retry" onPress={() => void resource.reload()} />}
        </>
      )}
    </Sheet>
  );
}
