import { useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { AdvisorConfig, ui } from "@canopy/contracts";
import { advisorCopy } from "@canopy/ui/advisor";
import { useOverview } from "../../state/overview";
import { useSession } from "../../state/session";
import { Notice } from "../../ui/Alert";
import { Icon } from "../../ui/Icon";
import { ProviderIcon } from "../../ui/ProviderIcon";
import { Switch } from "../../ui/Switch";
import { styles, useColors, useTypography } from "../../ui/theme";
import { advisorChoice, advisorConfig, advisorName, advisorOn } from "../advisor/advisor";
import { useAdvisorSections } from "../advisor/useAdvisorSections";
import { ModelPickerSheet } from "../models/ModelPicker";

/** The thread's advisor and its automatic review (web: Model settings). Changes apply from the next turn. */
export function ThreadAdvisor({ thread, disabled }: { thread: ui.Thread; disabled: boolean }) {
  const c = useColors();
  const type = useTypography();
  const { client, online } = useSession();
  const { workers, updateThread } = useOverview();
  const running = useRef(false);
  const [draft, setDraft] = useState<AdvisorConfig>();
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const worker = useMemo(() => workers.filter((w) => w.id === thread.workerId), [workers, thread.workerId]);
  const sections = useAdvisorSections(worker);
  const value = draft ?? thread.advisor;
  const chosen = advisorChoice(value, sections);
  const name = advisorName(value, chosen) || advisorCopy.off;
  const inactive = disabled || draft !== undefined || !client || !online || !!thread.archivedAt || !!thread.deletedAt;

  async function save(advisor: AdvisorConfig) {
    if (!client || inactive || running.current) return;
    running.current = true;
    setDraft(advisor);
    setFailed(false);

    try {
      const response = await client.api.updateThread({ threadId: thread.id, advisor });

      if (response.thread) updateThread(response.thread);
    } catch {
      setFailed(true);
    } finally {
      running.current = false;
      setDraft(undefined);
    }
  }

  return (
    <View
      style={{ minWidth: 0, paddingHorizontal: 8, paddingBottom: 4, borderBottomWidth: 1, borderBottomColor: c.rule }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${advisorCopy.label}: ${name}`}
        accessibilityHint={advisorCopy.hint}
        accessibilityState={{ disabled: inactive }}
        disabled={inactive}
        onPress={() => setOpen(true)}
        style={[styles.row, { minHeight: 48 }]}
      >
        <Text style={[type.chrome, { flex: 1, minWidth: 0, color: c.soft }]}>{advisorCopy.label}</Text>
        {advisorOn(value) ? <ProviderIcon provider={value.provider} size={16} /> : null}
        <Text numberOfLines={1} style={[type.chrome, { flexShrink: 1, color: c.text }]}>
          {name}
        </Text>
        <Icon name="chevron-up-down" />
      </Pressable>
      {advisorOn(value) && (
        <View style={[styles.row, { minHeight: 48, gap: 0 }]}>
          <Text style={[type.chrome, { flex: 1, minWidth: 0, color: c.soft }]}>{advisorCopy.review}</Text>
          <View style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}>
            <Switch
              size="sm"
              label={advisorCopy.review}
              value={value.automaticReview}
              disabled={inactive}
              onChange={(automaticReview) => void save({ ...value, automaticReview })}
            />
          </View>
        </View>
      )}
      {failed ? <Notice error>Could not save the advisor. Check the connection, then retry.</Notice> : null}
      <ModelPickerSheet
        title={advisorCopy.pick}
        visible={open}
        onClose={() => setOpen(false)}
        sections={sections}
        showProfile={sections.length > 1}
        value={chosen?.key}
        choices={[{ key: "off", label: advisorCopy.off, description: advisorCopy.offDetail }]}
        choice={advisorOn(value) ? undefined : "off"}
        onChoice={() => void save(advisorConfig(undefined, false))}
        onSelect={(next) => void save(advisorConfig(next, value?.automaticReview ?? false))}
      />
    </View>
  );
}
