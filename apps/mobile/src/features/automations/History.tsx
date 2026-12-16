import type { ui } from "@canopy/contracts";
import { linkLabel, runNote, runStatus, stepTarget, stepTitle } from "@canopy/domain/automation-runs";
import { router } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useOpenProjectMessage } from "../threads/project-message-jump";
import { useAppearance } from "../../state/appearance";
import { useOverviewThread } from "../../state/overview-threads";
import { Button, Notice } from "../../ui/components";
import { Icon } from "../../ui/Icon";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";

export function History({
  item,
  refresh,
  refreshing,
}: {
  item: ui.Automation;
  refresh: () => void;
  refreshing: boolean;
}) {
  const c = useColors();
  const type = useTypography();
  const { threadsEnabled } = useAppearance();

  return (
    <View style={layout.list}>
      <View style={styles.row}>
        <View style={layout.summary}>
          {item.enabled && !!item.status && <Text style={[type.small, { color: c.text }]}>{item.status}</Text>}
          {!!item.nextRunAt && (
            <Text style={[type.small, { color: c.muted }]}>
              Next check · {new Date(item.nextRunAt).toLocaleString()}
            </Text>
          )}
          {!item.runs.length && <Notice>No runs yet</Notice>}
        </View>
        <Button
          title="Refresh"
          label="Refresh run history"
          size="sm"
          icon="arrow-path"
          busy={refreshing}
          onPress={refresh}
          reserveTouchTarget
        />
      </View>
      {!threadsEnabled && item.runs.length > 0 && <Notice>Turn on Threads to open results.</Notice>}
      {item.runs.map((run) => (
        <View key={run.id} style={[layout.run, { borderColor: c.line }]}>
          <Text
            accessibilityRole="header"
            style={[type.small, weightedFont(type.small.fontFamily, "medium"), { color: c.text }]}
          >
            {runStatus(run)} · {run.event}
          </Text>
          <Text style={[type.meta, { color: c.muted }]}>{new Date(run.startedAt).toLocaleString()}</Text>
          {!!runNote(run) && <Text style={[type.small, { color: c.warning }]}>{runNote(run)}</Text>}
          {run.steps.length ? (
            run.steps.map((step, index) => (
              <RunStep key={index} id={step.threadId} step={step} single={run.steps.length === 1} />
            ))
          ) : (
            <>
              {!!run.detail && (
                <Text selectable style={[type.small, { color: c.soft }]}>
                  {run.detail}
                </Text>
              )}
              {threadsEnabled && run.threadIds.map((id) => <RunStep key={id} id={id} />)}
            </>
          )}
        </View>
      ))}
    </View>
  );
}

function RunStep({ id, step, single = false }: { id: string; step?: ui.AutomationRunStep; single?: boolean }) {
  const thread = useOverviewThread(id);
  const c = useColors();
  const type = useTypography();
  const { threadsEnabled } = useAppearance();
  const available = !!id && threadsEnabled && !thread?.deletedAt;
  const jump = useOpenProjectMessage(() => {});
  const label = step ? linkLabel(step, thread?.title || "") : thread?.title || "Open thread";

  return (
    <View style={layout.step}>
      {step && (
        <Text style={[type.small, { color: step.status === "Failed" ? c.danger : c.text }]}>
          {stepTitle(step, single)}
        </Text>
      )}
      {!!step?.detail && (!step.itemId || available) && (
        <Text selectable style={[type.small, { color: c.soft }]}>
          {step.detail}
        </Text>
      )}
      {available && (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={label}
          onPress={() => {
            const target = step && stepTarget(step);

            if (target) jump(target);
            else router.push({ pathname: "/thread/[id]", params: { id } });
          }}
          style={({ pressed }) => [styles.row, layout.link, pressed && { backgroundColor: c.pressed }]}
        >
          <Icon name="chat-bubble-left-right" color={c.accent} />
          <Text numberOfLines={2} style={[type.small, styles.fill, { color: c.accent }]}>
            {label}
          </Text>
          <Icon name="chevron-right" color={c.icon} />
        </Pressable>
      )}
    </View>
  );
}

const layout = StyleSheet.create({
  list: { gap: 12 },
  summary: { flex: 1, minWidth: 0, gap: 4 },
  run: { gap: 4, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  step: { gap: 4, paddingTop: 4 },
  link: { minHeight: 48, borderRadius: 6 },
});
