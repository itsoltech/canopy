import { useMemo, useState } from "react";
import { Text, View } from "react-native";
import { timestampDate, timestampMs } from "@bufbuild/protobuf/wkt";
import type { bots } from "@canopy/contracts";
import { Switch } from "../../ui/Switch";
import { useDevicePreferences } from "../settings/device-preferences";
import { routineClock } from "./routine-clock";
import { useScheduleAction } from "./useScheduleAction";
import { Button, IconButton, Notice } from "../../ui/components";
import { confirm } from "../../ui/Confirm";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import { SettingsGroup } from "../settings/SettingsGroup";
import { SettingsDisclosure } from "../settings/SettingsDisclosure";
import { PanelRow } from "../threads/ThreadPanel";
import { BotTriggers } from "./BotTriggers";

interface Props {
  conversation: bots.BotConversation;
  readOnly: boolean;
  onCreate: (() => void) | undefined;
  onHistory: ((id: string) => void) | undefined;
}

const previewSize = 3;

function nextRun(routine: bots.BotRoutine) {
  return routine.nextRunAt ? timestampMs(routine.nextRunAt) : Number.MAX_SAFE_INTEGER;
}

export function BotSchedules({ conversation, readOnly, onCreate, onHistory }: Props) {
  const c = useColors();
  const botId = conversation.bot?.id;
  const [expanded, setExpanded] = useState(false);

  const routines = useMemo(
    () => [...conversation.routines].sort((a, b) => Number(b.enabled) - Number(a.enabled) || nextRun(a) - nextRun(b)),
    [conversation.routines],
  );

  if (!botId) return null;

  return (
    <>
      <SettingsGroup
        title="Routines"
        centerHeader
        actions={
          !conversation.bot?.archived && (
            <Button
              title="Add routine"
              icon="plus"
              variant="text"
              size="sm"
              reserveTouchTarget
              disabled={!onCreate}
              onPress={() => onCreate?.()}
            />
          )
        }
      >
        {routines.length ? (
          routines
            .slice(0, expanded ? undefined : previewSize)
            .map((routine) => (
              <RoutineRow key={routine.id} botId={botId} routine={routine} readOnly={readOnly} onHistory={onHistory} />
            ))
        ) : (
          <Text style={[styles.meta, { color: c.muted }]}>No routines yet</Text>
        )}
        {routines.length > previewSize && (
          <Button
            size="sm"
            variant="text"
            title={expanded ? "Show fewer routines" : `Show all ${routines.length} routines`}
            onPress={() => setExpanded(!expanded)}
          />
        )}
      </SettingsGroup>
      {(!!conversation.triggers.length || !!conversation.reminders.length) && (
        <SettingsGroup>
          {!!conversation.triggers.length && (
            <BotTriggers botId={botId} triggers={conversation.triggers} readOnly={readOnly} />
          )}
          {!!conversation.reminders.length && (
            <SettingsDisclosure title={`Reminders · ${conversation.reminders.length}`}>
              {conversation.reminders.map((reminder) => (
                <ReminderRow key={reminder.id} botId={botId} reminder={reminder} readOnly={readOnly} />
              ))}
            </SettingsDisclosure>
          )}
        </SettingsGroup>
      )}
    </>
  );
}

function RoutineRow({
  botId,
  routine,
  readOnly,
  onHistory,
}: Pick<Props, "readOnly" | "onHistory"> & { botId: string; routine: bots.BotRoutine }) {
  const action = useScheduleAction(readOnly);
  const c = useColors("settings");
  const type = useTypography();
  const { values } = useDevicePreferences();
  const clock = useMemo(() => routineClock(routine.timezone, values.timeFormat), [routine.timezone, values.timeFormat]);
  const schedule = routine.scheduleText || routine.cron;

  const next =
    routine.nextRunAt && routine.enabled ? `Next run ${clock.format(timestampMs(routine.nextRunAt))}` : schedule;

  const outcome = routine.lastOutcome || (routine.lastRunAt ? "Completed" : "No runs yet");

  return (
    <View style={{ gap: 2 }}>
      <View style={styles.row}>
        <Text style={[type.chrome, weightedFont(type.chrome.fontFamily, "medium"), { color: c.text, flex: 1 }]}>
          {routine.title}
        </Text>
        <View style={{ flexDirection: "row" }}>
          <Switch
            size="sm"
            label={`${routine.enabled ? "Pause" : "Activate"} ${routine.title}`}
            value={routine.enabled}
            disabled={action.disabled}
            onChange={(enabled) =>
              void action.run((api) => api.setBotRoutineEnabled({ botId, routineId: routine.id, enabled }))
            }
          />
          <IconButton
            icon="trash"
            label={`Delete routine ${routine.title}`}
            disabled={action.disabled}
            onPress={() =>
              confirm({
                title: "Delete routine?",
                description: `This deletes “${routine.title}” and stops its queued and active runs. You cannot undo this.`,
                confirm: "Delete routine",
                action: () => void action.run((api) => api.deleteBotRoutine({ botId, routineId: routine.id })),
              })
            }
          />
        </View>
      </View>
      <Text style={[type.meta, { color: c.muted }]}>
        {routine.enabled ? next : `Paused · ${schedule}`} · {routine.timezone}
      </Text>
      <View style={styles.row}>
        <Text style={[type.meta, { color: c.muted, flex: 1 }]}>
          {!onHistory && routine.lastRunAt ? `Last run ${clock.format(timestampMs(routine.lastRunAt))} · ` : ""}
          {outcome}
        </Text>
        {onHistory && (
          <Button
            title="View history"
            label={`View history for ${routine.title}`}
            variant="text"
            size="sm"
            reserveTouchTarget
            onPress={() => onHistory(routine.id)}
          />
        )}
      </View>
      {action.error && <Notice error>{action.error}</Notice>}
    </View>
  );
}

function ReminderRow({ botId, reminder, readOnly }: { botId: string; reminder: bots.BotReminder; readOnly: boolean }) {
  const action = useScheduleAction(readOnly);

  return (
    <View style={{ gap: 8 }}>
      <PanelRow
        title={reminder.prompt}
        value={reminder.runAt ? timestampDate(reminder.runAt).toLocaleString() : ""}
        icon="clock"
      />
      <Button
        title="Cancel reminder"
        busy={action.busy}
        disabled={action.disabled}
        onPress={() => void action.run((api) => api.cancelBotReminder({ botId, reminderId: reminder.id }))}
      />
      {action.error && <Notice error>{action.error}</Notice>}
    </View>
  );
}
