import { useMemo } from "react";
import timeZones from "@canopy/ui/timezones";
import { Field, Notice } from "../../ui/components";
import { SettingChoice } from "./SettingsGroup";
import { ScheduleDate } from "./ScheduleDate";
import { SchedulePreview } from "./SchedulePreview";
import { SchedulePattern, type ScheduleHistory } from "./SchedulePattern";
import { limitProblem, type ScheduleEnd } from "./schedule-form";

export { SchedulePattern } from "./SchedulePattern";

export function ScheduleRecurrence({
  cron,
  setCron,
  timezone,
  setTimezone,
  until,
  limit,
  setEnd,
  completed,
  history,
}: ScheduleEnd & {
  cron: string;
  setCron: (v: string) => void;
  timezone: string;
  setTimezone: (v: string) => void;
  setEnd: (v: ScheduleEnd) => void;
  completed: number;
  history: ScheduleHistory;
}) {
  const limited = limit !== undefined;
  const ends = until ? (limited ? "both" : "until") : limited ? "count" : "never";
  const count = limited ? Math.min(5, Number(limit) - completed) : 5;

  return (
    <>
      <SchedulePattern cron={cron} onChange={setCron} history={history} />
      <ScheduleTimezone timezone={timezone} onChange={setTimezone} />
      <SettingChoice
        title="Ends"
        value={ends}
        options={[
          { value: "never", label: "Never" },
          { value: "until", label: "On a date" },
          { value: "count", label: "After a number of runs" },
          ...(ends === "both" ? [{ value: "both", label: "On a date or after a number of runs" }] : []),
        ]}
        onChange={(value) => {
          if (value === ends) return;
          setEnd({
            until: value === "until" ? until || new Date(Date.now() + 7 * 86400000).toISOString() : "",
            limit: value === "count" ? (limit ?? String(Math.max(completed + 1, 5))) : undefined,
          });
        }}
      />
      {!!until && <ScheduleDate title="End date" value={until} onChange={(until) => setEnd({ until, limit })} />}
      {limited && (
        <>
          <Field
            label="Runs"
            selectTextOnFocus
            value={limit}
            maxLength={10}
            keyboardType="number-pad"
            onChangeText={(value) => setEnd({ until, limit: value })}
          />
          {completed > 0 && (
            <Notice>
              {completed === 1
                ? "1 completed run counts toward this limit."
                : `${completed.toLocaleString()} completed runs count toward this limit.`}
            </Notice>
          )}
        </>
      )}
      {!limitProblem(limit, completed) && (
        <SchedulePreview cron={cron} timezone={timezone} count={count} until={until} />
      )}
    </>
  );
}

export function ScheduleTimezone({
  timezone,
  onChange,
  disabled = false,
}: {
  timezone: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const zones = useMemo(
    () => [...new Set([timezone, "UTC", ...timeZones])].map((value) => ({ value, label: value })),
    [timezone],
  );

  return (
    <SettingChoice
      title="Time zone"
      value={timezone}
      search="Search time zones"
      options={zones}
      onChange={onChange}
      disabled={disabled}
    />
  );
}
