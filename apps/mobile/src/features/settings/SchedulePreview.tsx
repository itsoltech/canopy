import { useEffect, useMemo, useState } from "react";
import { useIsFocused } from "expo-router";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { describeCron } from "@canopy/client-state/schedule-display";
import { readPreset } from "@canopy/client-state/discovery/schedule-presets";
import { useSession } from "../../state/session";
import { Button, Notice } from "../../ui/components";
import { useDevicePreferences } from "./device-preferences";
import type { SettingsApi } from "./resource";
import { cronFieldsProblem } from "./schedule-form";

type Props = { cron: string; timezone: string; count?: number; until?: string };

export function SchedulePreview(props: Props) {
  const { cron, timezone } = props;
  const { active, online, client } = useSession();
  const focused = useIsFocused();
  const api = active && online && focused ? client?.api : undefined;

  if (cronFieldsProblem(cron) || !timezone) return null;

  return (
    <>
      {readPreset(cron) && (
        <Notice>
          {describeCron(cron)} in {timezone}.
        </Notice>
      )}
      {api ? (
        <NextRuns key={JSON.stringify([cron, timezone])} {...props} api={api} />
      ) : (
        <Notice>Reconnect to preview the next runs.</Notice>
      )}
    </>
  );
}

// A changed pattern remounts the preview and cancels both the debounce and any pending read.
// The end date, run limit and clock format only affect which results we show.
function NextRuns({ cron, timezone, count, until, api }: Props & { api: SettingsApi }) {
  const { values } = useDevicePreferences();
  const [runs, setRuns] = useState<Date[]>();
  const [attempt, setAttempt] = useState(0);
  const size = count === undefined ? 3 : 5;
  const hour12 = values.timeFormat === "system" ? undefined : values.timeFormat === "12h";

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    const timer = setTimeout(() => {
      void api
        .previewSchedule({ cron, timezone, count: size }, { signal, timeoutMs: 15_000 })
        .then((preview) => {
          if (!signal.aborted) setRuns(preview.nextRuns.map(timestampDate));
        })
        .catch(() => {
          if (!signal.aborted) setRuns([]);
        });
    }, 300);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [api, cron, timezone, size, attempt]);

  const format = useMemo(() => {
    try {
      return new Intl.DateTimeFormat(undefined, {
        timeZone: timezone,
        dateStyle: "medium",
        timeStyle: "short",
        hour12,
      });
    } catch {
      return undefined;
    }
  }, [timezone, hour12]);

  if (!format) return <Notice error>This device can’t show times in this time zone. Choose another time zone.</Notice>;

  if (!runs) return <Notice>Checking next runs…</Notice>;

  if (!runs.length)
    return (
      <>
        <Notice error>Canopy couldn’t preview the next runs. Check the schedule and time zone.</Notice>
        <Button
          title="Try again"
          onPress={() => {
            setRuns(undefined);
            setAttempt((value) => value + 1);
          }}
        />
      </>
    );

  const next = runs.slice(0, count).filter((date) => !until || date.getTime() <= Date.parse(until));

  if (!next.length) return <Notice error>The task ends before its first run. Choose a later end date.</Notice>;

  const label = next.length === 1 ? "Next run" : "Next runs";

  return (
    <Notice>
      {[readPreset(cron) ? label : `${label} in ${timezone}`, ...next.map((date) => format.format(date))].join("\n")}
    </Notice>
  );
}
