import { formatLocalDateTime } from "#lib/shared/format.ts";

export function localTime(iso: string) {
  const date = new Date(iso);

  return Number.isNaN(date.valueOf()) ? "" : formatLocalDateTime(date);
}

export * from "@canopy/client-state/room-view";
