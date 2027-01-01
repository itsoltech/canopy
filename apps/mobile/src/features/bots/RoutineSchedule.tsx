import { memo, useLayoutEffect, useState } from "react";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { RoutineTiming } from "@canopy/domain/bot-chat";
import { useSession } from "../../state/session";
import { Button, Notice } from "../../ui/components";
import { useDevicePreferences } from "../settings/device-preferences";
import { SchedulePattern, ScheduleTimezone } from "../settings/ScheduleRecurrence";

interface Props {
  enabled: boolean;
  busy: boolean;
  onChange: (timing: RoutineTiming | undefined) => void;
}

/** Only a future occurrence confirmed by the gateway enables delivery. */
export const RoutineSchedule = memo(function RoutineSchedule({ enabled, busy, onChange }: Props) {
  const { client, active, online } = useSession();
  const { values } = useDevicePreferences();
  const [cron, setCron] = useState("0 9 * * *");
  const [timezone, setTimezone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const [preview, setPreview] = useState<string>();
  const [revision, setRevision] = useState(0);
  const hour12 = values.timeFormat === "system" ? undefined : values.timeFormat === "12h";
  const available = active && online && enabled && !!client;

  useLayoutEffect(() => {
    onChange(undefined);
    setPreview(undefined);

    if (!client || !available || !cron) return;

    const request = new AbortController();
    const { signal } = request;
    const api = client.api;
    const refresh = () => setRevision((value) => value + 1);

    async function check() {
      try {
        const { nextRuns } = await api.previewSchedule({ cron, timezone, count: 1 }, { signal, timeoutMs: 15_000 });

        if (signal.aborted) return;
        const next = nextRuns[0] && timestampDate(nextRuns[0]);

        if (!next || next.getTime() <= Date.now()) {
          setPreview("");

          return;
        }

        const label = next.toLocaleString(undefined, {
          timeZone: timezone,
          hour12,
          dateStyle: "medium",
          timeStyle: "short",
        });

        setPreview(`Next run ${label} · ${timezone}`);
        onChange({ cron, timezone, next: next.getTime() });
        timer = setTimeout(refresh, next.getTime() - Date.now());
      } catch {
        if (!signal.aborted) setPreview("");
      }
    }

    let timer = setTimeout(() => void check(), 250);

    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [available, client, cron, timezone, hour12, revision, onChange]);

  return (
    <>
      <SchedulePattern routine cron={cron} disabled={busy} onChange={setCron} />
      <ScheduleTimezone timezone={timezone} disabled={busy} onChange={setTimezone} />
      {!cron ? (
        <Notice error>Enter a time from 00:00 to 23:59.</Notice>
      ) : available && preview === "" ? (
        <>
          <Notice error>Couldn’t check the next run.</Notice>
          <Button title="Try again" disabled={busy} onPress={() => setRevision((value) => value + 1)} />
        </>
      ) : available ? (
        <Notice>{preview ?? "Checking next run…"}</Notice>
      ) : null}
    </>
  );
});
