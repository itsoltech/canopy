import { create } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import {
  Provider,
  ProviderUsageSnapshotSchema,
  type ProviderUsageSnapshot,
  type ProviderUsageWindow,
} from "@canopy/contracts";
import { accountText } from "./provider-accounts.ts";

const names = new Map([
  ["usage", "Usage"],
  ["five_hour", "5-hour"],
  ["one_day", "Daily"],
  ["seven_day", "Weekly"],
  ["thirty_day", "Monthly"],
  ["primary_limit", "Primary limit"],
  ["secondary_limit", "Secondary limit"],
  ["seven_day_opus", "Weekly Opus"],
  ["seven_day_sonnet", "Weekly Sonnet"],
  ["seven_day_overage_included", "Weekly included usage"],
  ["overage", "Extra usage"],
]);

const codexPeriods = new Map([
  [300, "five_hour"],
  [1440, "one_day"],
  [10080, "seven_day"],
  [43200, "thirty_day"],
]);

export function codexQuotaPeriod(minutes: number): string | undefined {
  if (!Number.isSafeInteger(minutes) || minutes <= 0 || minutes > 525600) return undefined;

  return codexPeriods.get(minutes) ?? "duration";
}

/** Workspace ids can be shared by several seats. Both sources hash the same workspace and login pair. */
export function codexQuotaAccountIdentity(workspace: string, email: string): string | undefined {
  const login = email.trim().toLowerCase();

  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(workspace) || login.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(login))
    return undefined;

  return JSON.stringify([workspace, login]);
}

/** Quota resets use epoch milliseconds here; implausible upstream or cached dates are unknown. */
export const isUsageResetPlausible = (resetAt: number, now = Date.now()) =>
  Number.isFinite(resetAt) && resetAt > 0 && resetAt <= now + 400 * 86_400_000;

export function usageWindowName(key: string, minutes = 0): string {
  if (key === "duration" && Number.isSafeInteger(minutes) && minutes > 0) {
    const number = new Intl.NumberFormat();

    return minutes % 1440 === 0
      ? `${number.format(minutes / 1440)}-day`
      : minutes % 60 === 0
        ? `${number.format(minutes / 60)}-hour`
        : `${number.format(minutes)}-minute`;
  }

  return names.get(key) ?? "Usage";
}

export const isAntigravityQuota = (key: string) => /^antigravity_quota_[a-f0-9]{24}$/.test(key);

const limitKeys = new Set([
  "five_hour",
  "one_day",
  "seven_day",
  "thirty_day",
  "usage",
  "seven_day_opus",
  "seven_day_sonnet",
  "seven_day_overage_included",
]);

export function generalWindowLimitKey(minutes: number): string {
  return codexPeriods.get(minutes) ?? `duration:${minutes}`;
}

export function isValidProviderLimitKey(key: string, provider?: Provider): boolean {
  if (limitKeys.has(key)) return true;

  if (isAntigravityQuota(key)) return provider === undefined || provider === Provider.ANTIGRAVITY;
  const duration = /^duration:([1-9]\d{0,5})$/.exec(key);

  if (!duration) return false;
  const minutes = Number(duration[1]);

  return Number.isSafeInteger(minutes) && minutes > 0 && minutes <= 525600;
}

export function usageLimitKeyName(key: string): string {
  const duration = /^duration:([1-9]\d{0,5})$/.exec(key);

  if (duration) return usageWindowName("duration", Number(duration[1]));

  if (isAntigravityQuota(key)) return "Quota pool";

  return names.get(key) ?? "Usage";
}

export function usageWindowLabel(window: ProviderUsageWindow): string {
  return window.label || usageWindowName(window.key, window.windowMinutes);
}

/** Allowlist at both transport boundaries; unavailable percentages remain absent. */
function sanitizeUsageWindows(windows: readonly ProviderUsageWindow[], allowAntigravity = false) {
  const seen = new Set<string>();

  return windows
    .filter((w) => {
      const identity = `${w.key}:${w.windowMinutes}`;

      if (
        (!names.has(w.key) &&
          !(w.key === "duration" && w.windowMinutes > 0 && w.windowMinutes <= 525600) &&
          !(allowAntigravity && isAntigravityQuota(w.key) && w.windowMinutes === 0)) ||
        seen.has(identity)
      )
        return false;
      seen.add(identity);

      return true;
    })
    .slice(0, 8)
    .map((w) => ({
      key: w.key,
      label: isAntigravityQuota(w.key) ? accountText(w.label).slice(0, 80) : "",
      windowMinutes: w.windowMinutes,
      usedPercent:
        w.usedPercent !== undefined && Number.isFinite(w.usedPercent) && w.usedPercent >= 0
          ? Math.min(w.usedPercent, 100)
          : undefined,
      resetsAt: validDate(w.resetsAt),
      reached: w.reached,
      warning: w.warning,
    }));
}

const validDate = (date: ProviderUsageWindow["resetsAt"]) =>
  date && date.seconds > 0n && date.seconds < 253402300800n && date.nanos >= 0 && date.nanos < 1e9 ? date : undefined;

export function sanitizeProviderUsage(value: ProviderUsageSnapshot, provider?: Provider): ProviderUsageSnapshot {
  const quota = value.codexQuota;

  return create(ProviderUsageSnapshotSchema, {
    observedAt: validDate(value.observedAt),
    windows: sanitizeUsageWindows(value.windows, provider === Provider.ANTIGRAVITY),
    creditsAvailable: value.creditsAvailable,
    unlimitedCredits: value.unlimitedCredits,
    usingExtraUsage: value.usingExtraUsage,
    codexQuota:
      quota && /^[a-f0-9]{64}$/.test(quota.accountKey) && /^[a-f0-9-]{36}$/.test(quota.sessionKey)
        ? {
            accountKey: quota.accountKey,
            sessionKey: quota.sessionKey,
            observedAt: validDate(quota.observedAt),
            ordinaryUsageAllowed: quota.ordinaryUsageAllowed,
            windows: sanitizeUsageWindows(quota.windows),
          }
        : undefined,
  });
}

export function activeUsageWindows(snapshot: Pick<ProviderUsageSnapshot, "windows"> | undefined, now = Date.now()) {
  return snapshot?.windows.filter((w) => !w.resetsAt || timestampDate(w.resetsAt).getTime() > now) ?? [];
}

export function usageWarningWindows(snapshot: ProviderUsageSnapshot | undefined, now = Date.now()) {
  return activeUsageWindows(snapshot, now).filter((w) => w.reached || w.warning || (w.usedPercent ?? 0) >= 90);
}

const windowDurations = new Map([
  ["five_hour", 300],
  ["one_day", 1440],
  ["seven_day", 10080],
  ["seven_day_opus", 10080],
  ["seven_day_sonnet", 10080],
  ["seven_day_overage_included", 10080],
  ["thirty_day", 43200],
]);

export interface UsagePace {
  readonly expectedLeft: number;
  readonly difference: number;
}

/**
 * Compare the latest reported balance with even use until reset, not a forecast of future consumption.
 * Old snapshots may omit the duration of named windows. Unknown periods and expired readings have no pace.
 */
export function usagePace(window: ProviderUsageWindow, now = Date.now()) {
  const minutes = window.windowMinutes || windowDurations.get(window.key);
  const used = window.reached ? 100 : window.usedPercent;

  if (!minutes || minutes <= 0 || used === undefined || !Number.isFinite(used) || !window.resetsAt) return undefined;
  const reset = timestampDate(window.resetsAt).getTime();
  const remaining = reset - now;
  const duration = minutes * 60_000;

  if (!isUsageResetPlausible(reset, now) || remaining <= 0 || remaining > duration) return undefined;

  return paceAtTarget(100 - used, (remaining / duration) * 100);
}

export function paceAtTarget(left: number, expectedLeft: number): UsagePace {
  return { expectedLeft, difference: Math.round(left - expectedLeft) };
}

export function usageReset(window: Pick<ProviderUsageWindow, "resetsAt">, relative = false, now = Date.now()): string {
  if (!window.resetsAt) return "";
  const date = timestampDate(window.resetsAt);

  if (!isUsageResetPlausible(date.getTime(), now)) return "";

  if (relative) {
    const minutes = Math.max(0, Math.ceil((date.getTime() - now) / 60_000));

    if (!minutes) return "Reset due";
    const hours = Math.ceil(minutes / 60);
    const number = new Intl.NumberFormat();

    return hours >= 24
      ? `Resets in ${number.format(Math.floor(hours / 24))} d ${number.format(hours % 24)} h`
      : minutes >= 60
        ? `Resets in ${number.format(hours)} h`
        : `Resets in ${number.format(minutes)} min`;
  }

  return `resets ${date.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}`;
}

const warningPercent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 0 });

export function usageWarningSummary(window: ProviderUsageWindow) {
  if (window.reached || (window.usedPercent ?? 0) >= 100) return "Usage limit reached";

  if (window.usedPercent === undefined) return "Usage limit almost reached";

  const remaining = (100 - window.usedPercent) / 100;

  return remaining < 0.01
    ? `Less than ${warningPercent.format(0.01)} left`
    : `${warningPercent.format(remaining)} left`;
}

export function usageWarningLabel(window: ProviderUsageWindow) {
  const label = usageWindowLabel(window);

  if (window.label)
    return label.replace(/\bFive Hour Limit Remaining$/i, "5-hour limit").replace(/\bLimit Remaining$/i, "limit");

  return label.endsWith(" limit") ? label : `${label} limit`;
}

export function usageBillingNotice(snapshot: ProviderUsageSnapshot | undefined, now = Date.now()): string | undefined {
  if (snapshot?.usingExtraUsage === true) return "Extra usage credits are active.";

  if (
    (snapshot?.creditsAvailable || snapshot?.unlimitedCredits) &&
    activeUsageWindows(snapshot, now).some((w) => w.reached || (w.usedPercent ?? 0) >= 100)
  )
    return "Plan limit reached. Further turns may use credits.";

  return undefined;
}

/** Stable machine-readable failure code; reset time survives persistence and later account changes. */
export function usageLimitCode(snapshot: ProviderUsageSnapshot | undefined, fallback = "usage_limit"): string {
  const exhausted = exhaustedUsageWindows(snapshot);

  // Antigravity buckets can belong to different models. Attach a bucket only when there's a single candidate.
  if (exhausted.some((w) => isAntigravityQuota(w.key)) && exhausted.length !== 1) return fallback;
  const window = exhausted.sort((a, b) => resetMs(b) - resetMs(a))[0];

  return window ? `usage_limit:${window.key}:${window.resetsAt?.seconds ?? ""}` : fallback;
}

export function exhaustedUsageWindows(snapshot: ProviderUsageSnapshot | undefined, now = Date.now()) {
  return activeUsageWindows(snapshot, now).filter((w) => w.reached || (w.usedPercent ?? 0) >= 100);
}

export function hasUsageCapacity(window: Pick<ProviderUsageWindow, "reached" | "usedPercent">): boolean {
  return !window.reached && window.usedPercent !== undefined && window.usedPercent < 100;
}

export function resetMs(window: Pick<ProviderUsageWindow, "resetsAt">): number {
  return window.resetsAt ? timestampDate(window.resetsAt).getTime() : 0;
}

export function usageLimitFailure(code: string, now = Date.now()) {
  const match = /^usage_limit:([a-z0-9_]+):(\d{1,12})$/.exec(code);

  if (!match) return;
  const [, key = "", seconds = ""] = match;
  const resetAt = Number(seconds) * 1000;

  if ((names.has(key) || key === "duration" || isAntigravityQuota(key)) && isUsageResetPlausible(resetAt, now))
    return { key, resetAt };

  return undefined;
}

export function usageFailureHeading(code: string): string | undefined {
  const match = /^usage_limit:([a-z_]+):(\d*)$/.exec(code);

  if (!match || !names.has(match[1]!)) return undefined;
  const date = match[2] ? new Date(Number(match[2]) * 1000) : undefined;

  const reset =
    date && Number.isFinite(date.getTime())
      ? ` · resets ${date.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}`
      : "";

  return `${usageWindowName(match[1]!)} limit reached${reset}`;
}
