import { useState } from "react";
import { weekdays } from "@canopy/client-state/discovery/schedule-plan";
import {
  frequencies,
  presetCron,
  readPreset,
  type Frequency,
  type Preset,
} from "@canopy/client-state/discovery/schedule-presets";
import type { ScheduleDraft } from "@canopy/client-state/discovery/workflow-schedule";
import { Field, Notice } from "../../ui/components";
import { useTypography } from "../../ui/theme";
import { SettingChoice } from "./SettingsGroup";

const options = (length: number) =>
  Array.from({ length }, (_, i) => {
    const value = String(i).padStart(2, "0");

    return { value, label: value };
  });

const hours = options(24);
const minutes = options(60);
const days = weekdays.map((label, index) => ({ value: String(index), label }));

/** A dismissed step sheet can reopen while the owner is still editing the same workflow. */
export function useScheduleHistory() {
  const [saved, setSaved] = useState<ScheduleDraft>({});

  return { ...saved, remember: (update: ScheduleDraft) => setSaved((current) => ({ ...current, ...update })) };
}

export type ScheduleHistory = ReturnType<typeof useScheduleHistory>;

interface Props {
  cron: string;
  onChange: (value: string) => void;
  routine?: boolean;
  disabled?: boolean;
  maxLength?: number;
  history?: ScheduleHistory;
}

/** Keep custom input editable even while it happens to match a preset. */
export function SchedulePattern({ cron, onChange, routine, disabled, history, maxLength }: Props) {
  const type = useTypography();
  const [original] = useState(cron);
  const [preset, setPreset] = useState(() => readPreset(cron));

  function apply(next: Preset) {
    setPreset(next);
    const time = routine && /^\d:\d\d$/.test(next.time) ? "0" + next.time : next.time;
    const value = presetCron({ ...next, time }, original);

    if (value !== cron) onChange(value);
  }

  function repeat(frequency: Frequency) {
    if (frequency === (preset?.frequency ?? "custom")) return;

    if (frequency === "custom") {
      setPreset(undefined);

      if (history?.custom !== undefined) {
        onChange(history.custom);
        history.remember({ custom: undefined });
      }

      return;
    }

    const current = preset ?? readPreset(cron);

    if (!preset) history?.remember({ custom: cron });
    apply({ frequency, time: current?.time || "09:00", weekday: current?.weekday ?? "1" });
  }

  return (
    <>
      <SettingChoice<Frequency>
        title="How often"
        value={preset?.frequency ?? "custom"}
        disabled={disabled}
        onChange={repeat}
        options={frequencies.filter(({ value }) => !routine || (value !== "hourly" && value !== "custom"))}
      />
      {!preset ? (
        <>
          <Field
            label="Cron expression"
            value={cron}
            maxLength={maxLength}
            editable={!disabled}
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            style={type.mono}
            onChangeText={onChange}
          />
          <Notice>
            Enter minute, hour, day of month, month and day of week. Leave at least 5 minutes between runs.
          </Notice>
        </>
      ) : (
        <>
          {preset.frequency === "weekly" && (
            <SettingChoice
              title="Day of the week"
              value={preset.weekday}
              disabled={disabled}
              onChange={(weekday) => apply({ ...preset, weekday })}
              options={days}
            />
          )}
          {routine ? (
            <Field
              label="Time (24-hour)"
              editable={!disabled}
              value={preset.time}
              onChangeText={(time) => apply({ ...preset, time })}
              placeholder="09:00"
              keyboardType="numbers-and-punctuation"
              maxLength={5}
            />
          ) : (
            <>
              {preset.frequency !== "hourly" && (
                <SettingChoice
                  title="Hour (00–23)"
                  value={preset.time.slice(0, 2)}
                  options={hours}
                  disabled={disabled}
                  onChange={(hour) => apply({ ...preset, time: hour + preset.time.slice(2) })}
                />
              )}
              <SettingChoice
                title={preset.frequency === "hourly" ? "At minute" : "Minute"}
                value={preset.time.slice(3)}
                disabled={disabled}
                options={minutes}
                onChange={(minute) => apply({ ...preset, time: preset.time.slice(0, 3) + minute })}
              />
            </>
          )}
        </>
      )}
    </>
  );
}
