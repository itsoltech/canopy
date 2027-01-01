import type { ScheduleHistory } from "../../settings/SchedulePattern";
import type { Schedule } from "@canopy/client-state/discovery/workflow-schedule";
import { SchedulePreview } from "../../settings/SchedulePreview";
import { SchedulePattern, ScheduleTimezone } from "../../settings/ScheduleRecurrence";

interface Props {
  step: Schedule;
  onChange: (next: Schedule) => void;
  history: ScheduleHistory;
}

export function ScheduleFields({ step, onChange, history }: Props) {
  return (
    <>
      <SchedulePattern
        history={history}
        cron={step.cron}
        maxLength={256}
        onChange={(cron) => onChange({ ...step, cron })}
      />
      <ScheduleTimezone timezone={step.timezone} onChange={(timezone) => onChange({ ...step, timezone })} />
      <SchedulePreview cron={step.cron} timezone={step.timezone} />
    </>
  );
}
