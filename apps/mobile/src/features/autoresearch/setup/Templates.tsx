import type { ResearchConfig, ResearchTemplate } from "@canopy/domain/autoresearch";
import { randomUUID } from "expo-crypto";
import { useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useSharedQuery } from "../../../state/queries";
import { useSession } from "../../../state/session";
import { Button, Field, Notice } from "../../../ui/components";
import { confirm } from "../../../ui/Confirm";
import { toast } from "../../../ui/toast-store";
import { ChoiceField } from "../../automations/fields/ChoiceField";
import { researchFailure, useResearchPlans } from "../resource";

const key = "AutoresearchTemplates";

interface Props {
  read: () => ResearchConfig | undefined;
  onUse: (config: ResearchConfig) => void;
}

function useTemplates(read: Props["read"]) {
  const plans = useResearchPlans();
  const { active, online, queries } = useSession();
  const focused = useIsFocused();
  const templates = useSharedQuery(key, (signal) => plans.templates(signal), active && online && focused, 0);
  const [id, select] = useState("");
  const [name, setName] = useState("");
  const [action, setAction] = useState<"save" | "remove">();
  const [error, setError] = useState("");
  const selected = templates.data?.find((item) => item.id === id);
  const pending = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
    };
  }, []);

  async function update(item: ResearchTemplate, operation: "save" | "remove") {
    if (pending.current || !mounted.current) return;
    pending.current = true;
    setAction(operation);
    setError("");

    try {
      if (operation === "save") await plans.save(item.id, item.name, item.config);
      else await plans.remove(item.id);

      if (!mounted.current) return;

      if (operation === "save") setName("");
      select(operation === "save" ? item.id : "");
      toast(operation === "save" ? "Template saved" : "Template deleted");
    } catch (cause) {
      if (mounted.current)
        setError(researchFailure(cause, "Couldn’t confirm the change. Check your templates before trying again."));
    } finally {
      if (!queries.disposed) queries.invalidate(key);
      pending.current = false;

      if (mounted.current) setAction(undefined);
    }
  }

  function save() {
    const config = read();

    if (config && name.trim()) void update({ id: randomUUID(), name: name.trim(), config }, "save");
  }

  function remove(item: ResearchTemplate) {
    confirm({
      title: "Delete template?",
      description: `This permanently deletes “${item.name}”. Existing runs stay in your history.`,
      confirm: "Delete template",
      action: () => void update(item, "remove"),
    });
  }

  return { templates, online, id, select, name, setName, action, error, selected, save, remove };
}

export function Templates({ read, onUse }: Props) {
  const { templates, online, id, select, name, setName, action, error, selected, save, remove } = useTemplates(read);

  return (
    <>
      {!online ? (
        <Notice error>Reconnect to your gateway to use templates.</Notice>
      ) : templates.error ? (
        <>
          <Notice error>Couldn’t load templates. Check your connection.</Notice>
          <Button
            size="sm"
            title="Retry"
            busy={templates.loading}
            onPress={() => void templates.reload().catch(() => {})}
          />
        </>
      ) : !templates.data ? (
        <Notice>Loading templates…</Notice>
      ) : (
        templates.data.length > 0 && (
          <View style={{ gap: 8 }}>
            <ChoiceField
              label="Saved template"
              value={id}
              options={templates.data.map((item) => ({
                value: item.id,
                label: item.name,
                description: item.config.question,
                wrapLabel: true,
              }))}
              search={templates.data.length > 6 ? "Search templates" : undefined}
              onChange={select}
            />
            {selected && (
              <>
                <Notice>Using this template replaces the current setup, including the project and model.</Notice>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
                  <Button
                    size="sm"
                    title="Use template"
                    reserveTouchTarget
                    disabled={!!action}
                    onPress={() => {
                      onUse(selected.config);
                      toast("Template applied");
                    }}
                  />
                  <Button
                    size="sm"
                    title="Delete template"
                    reserveTouchTarget
                    variant="danger"
                    disabled={!!action}
                    busy={action === "remove"}
                    onPress={() => remove(selected)}
                  />
                </View>
              </>
            )}
          </View>
        )
      )}
      <Field label="New template name" maxLength={120} value={name} onChangeText={setName} editable={!action} />
      {!!error && <Notice error>{error}</Notice>}
      <Button
        size="sm"
        title="Save template"
        disabled={!online || !name.trim() || !!action}
        busy={action === "save"}
        onPress={save}
      />
    </>
  );
}
