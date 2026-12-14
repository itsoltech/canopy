import { useEffect, useState } from "react";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { Trigger } from "@canopy/domain/automations";
import { useSession } from "../../../state/session";
import { Button, Field, Notice } from "../../../ui/components";
import { useTypography } from "../../../ui/theme";
import { useDevicePreferences } from "../../settings/device-preferences";
import { ScheduleTimezone } from "../../settings/ScheduleRecurrence";

type Schedule = Extract<Trigger, { kind: "cron" }>;

export function ScheduleFields({ step, onChange }: { step: Schedule; onChange: (next: Schedule) => void }) {
  const type = useTypography();

  return (
    <>
      <Field
        label="Cron expression"
        value={step.cron}
        maxLength={256}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        style={type.mono}
        onChangeText={(cron) => onChange({ ...step, cron })}
      />
      <Notice>Minute, hour, day of month, month, day of week.</Notice>
      <ScheduleTimezone timezone={step.timezone} onChange={(timezone) => onChange({ ...step, timezone })} />
      {!!step.cron.trim() && <SchedulePreview key={JSON.stringify([step.cron, step.timezone])} {...step} />}
    </>
  );
}

function SchedulePreview({ cron, timezone }: Schedule) {
  const { active, online, client } = useSession();
  const { values } = useDevicePreferences();
  const [runs, setRuns] = useState<string[]>();
  const [attempt, setAttempt] = useState(0);
  const api = active && online ? client?.api : undefined;
  const hour12 = values.timeFormat === "system" ? undefined : values.timeFormat === "12h";

  useEffect(() => {
    if (!api) return;
    const controller = new AbortController();
    const { signal } = controller;

    const timer = setTimeout(() => {
      void api
        .previewSchedule({ cron, timezone, count: 3 }, { signal, timeoutMs: 15_000 })
        .then((preview) => {
          if (signal.aborted) return;

          const format = new Intl.DateTimeFormat(undefined, {
            timeZone: timezone,
            dateStyle: "medium",
            timeStyle: "short",
            hour12,
          });

          setRuns(preview.nextRuns.map((time) => format.format(timestampDate(time))));
        })
        .catch(() => {
          if (!signal.aborted) setRuns([]);
        });
    }, 300);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [api, cron, timezone, hour12, attempt]);

  if (!api) return <Notice>Reconnect to preview the next runs.</Notice>;

  if (!runs) return <Notice>Checking next runs…</Notice>;

  if (!runs.length)
    return (
      <>
        <Notice error>Canopy couldn’t preview the next runs. Check the cron expression and time zone.</Notice>
        <Button
          title="Try again"
          onPress={() => {
            setRuns(undefined);
            setAttempt((value) => value + 1);
          }}
        />
      </>
    );

  return <Notice>{["Next runs", ...runs].join("\n")}</Notice>;
}
