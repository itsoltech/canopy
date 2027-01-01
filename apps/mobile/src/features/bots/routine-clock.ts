export function routineClock(timeZone: string, timeFormat: string) {
  const options: Intl.DateTimeFormatOptions = {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: timeFormat === "system" ? undefined : timeFormat === "12h",
  };

  try {
    return new Intl.DateTimeFormat(undefined, { ...options, timeZone });
  } catch {
    // The device may have an older time zone database than the gateway.
    return new Intl.DateTimeFormat(undefined, { ...options, timeZone: "UTC", timeZoneName: "short" });
  }
}
