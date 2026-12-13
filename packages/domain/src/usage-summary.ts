import { Provider, type ProviderUsageWindow, type ui } from "@canopy/contracts";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import {
  activeUsageWindows,
  generalWindowLimitKey,
  resetMs,
  usagePace,
  type UsagePace,
  usageReset,
  usageWindowLabel,
  usageWindowName,
} from "./provider-usage.ts";
import { proxyAccountMark } from "./proxy-accounts.ts";
import {
  eligibleProxyAccount,
  proxyCapacityGroups,
  proxyPlanLimits,
  supportedProxyAccounts,
} from "./proxy-capacity.ts";
import { usageTone, type SidebarUsageAccount, type UsageGlance, type UsageTone } from "./sidebar-usage.ts";

/** One limit window of a provider row: the lowest reading of all its accounts, weighted for proxies. */
export interface SummaryWindow {
  readonly limitKey: string;
  readonly name: string;
  readonly minutes: number;
  readonly percentLeft: number;
  readonly resetsAt: ProviderUsageWindow["resetsAt"];
  readonly pace: UsagePace | undefined;
}

/**
 * A track in the meter. Account columns keep the same width and position in every bar.
 * A summary track repeats the window heading. Only a confirmed plan rule can set `noLimit`.
 */
export interface SummarySegment {
  readonly noLimit: boolean;
  readonly units: number;
  readonly percentLeft: number | undefined;
  readonly expectedLeft: number | undefined;
  readonly summary?: true;
}

/** One detailed limit, with account columns where the readings identify accounts. */
export interface SummaryMeter {
  readonly key: string;
  readonly window: SummaryWindow;
  readonly segments: readonly SummarySegment[];
}

/** One provider in the usage summary (web and mobile SidebarUsage). */
export interface UsageSummaryRow {
  readonly provider: Provider;
  readonly name: string;
  /** The longest general window, or the lowest scoped limit when no general window is available. */
  readonly window: SummaryWindow | undefined;
  /** A shorter window with less left than `window`: the limit that binds first. */
  readonly binding: SummaryWindow | undefined;
  /**
   * Main window tracks. Account columns are ordered by plan units, with unknown plans counting as 1.
   */
  readonly segments: readonly SummarySegment[];
  /**
   * Shorter general windows (e.g. 5-hour), shortest first, shown above `window`. Each has the same columns;
   * accounts without a reading retain their columns.
   */
  readonly shorter: readonly SummaryMeter[];
  /** Model or usage pools with their own limits. */
  readonly scoped: readonly SummaryMeter[];
  /** Aligned columns when a plan has a five-hour cap but no account reports a current reading. */
  readonly fiveHourPlaceholder: readonly SummarySegment[];
  /** Independent provider-level billing state: confirmed extra usage credits are active. */
  readonly extra: boolean;
  readonly tone: UsageTone;
  readonly word: "Low" | "Extra usage" | undefined;
}

/** A proxy in use whose accounts the summary cannot include yet. */
export interface UsageSummaryNote {
  readonly proxyId: string;
  readonly text: string;
  readonly checking: boolean;
}

const providers = [
  { provider: Provider.CLAUDE, mark: "CLAUDE", name: "Claude" },
  { provider: Provider.CODEX, mark: "CODEX", name: "Codex" },
  { provider: Provider.GROK, mark: "GROK", name: "Grok" },
] as const;

const fiveHours = 300;
const oneWeek = 10080;

/** Windows for the whole account. Scoped limits are keyed by their scope, independent of duration. */
const general = new Map([
  ["five_hour", fiveHours],
  ["one_day", 1440],
  ["seven_day", oneWeek],
  ["thirty_day", 43200],
]);

const minutesOf = (key: string, windowMinutes: number) =>
  general.get(key) ?? (key === "duration" && windowMinutes > 0 ? windowMinutes : undefined);

const claudeScoped = new Set(["usage", "seven_day_opus", "seven_day_sonnet", "seven_day_overage_included"]);

function add(
  windows: Map<number, SummaryWindow>,
  { key, windowMinutes, resetsAt }: Pick<ProviderUsageWindow, "key" | "windowMinutes" | "resetsAt">,
  left: number,
  pace: SummaryWindow["pace"],
) {
  const minutes = minutesOf(key, windowMinutes);

  if (minutes === undefined || !Number.isFinite(left)) return;
  const percentLeft = Math.max(0, Math.min(100, left));
  windows.set(
    minutes,
    lowestRemaining(windows.get(minutes), {
      limitKey: generalWindowLimitKey(minutes),
      name: usageWindowName(key, windowMinutes),
      minutes,
      percentLeft,
      resetsAt,
      pace,
    }),
  );
}

type ColumnAccount = ui.ProxyAccount | SidebarUsageAccount;

interface AccountColumn {
  readonly plan: ReturnType<typeof proxyPlanLimits>;
  readonly readings: Map<number | string, { units: number; left: number; expectedLeft: number | undefined }>;
}

/** Account objects distinguish matching IDs behind different proxies. */
class Columns {
  private readonly list = new Map<ColumnAccount, AccountColumn>();

  include(account: ColumnAccount) {
    this.list.set(account, {
      plan: "plan" in account ? proxyPlanLimits(account) : undefined,
      readings: new Map(),
    });
  }

  record(account: ColumnAccount, key: number | string, units: number, left: number, expectedLeft: number | undefined) {
    const readings = this.list.get(account)?.readings;

    if (!readings) return;
    const previous = readings.get(key);

    if (previous && previous.left <= left) return;
    readings.set(key, {
      units: previous?.units ?? units,
      left: Math.min(100, Math.max(0, left)),
      expectedLeft,
    });
  }

  bar(main: number | string, key: number | string): SummarySegment[] {
    return [...this.list.values()]
      .map(({ plan, readings }) => {
        const reading = readings.get(key);
        const mainUnits = readings.get(main)?.units ?? (main === oneWeek ? plan?.seven_day : undefined);

        return {
          noLimit: key === fiveHours && !reading && plan?.five_hour === null,
          units: mainUnits ?? readings.values().next().value?.units ?? 1,
          percentLeft: reading?.left,
          expectedLeft: reading?.expectedLeft,
        };
      })
      .sort((a, b) => b.units - a.units);
  }

  fiveHourPlaceholder(main: SummaryWindow, windows: ReadonlyMap<number, SummaryWindow>): SummarySegment[] {
    if (windows.has(fiveHours)) return [];
    const hasCappedPlan = [...this.list.values()].some(({ plan }) => plan?.five_hour != null);

    return hasCappedPlan ? this.bar(main.minutes, fiveHours) : [];
  }
}

const proxyAccounts = (proxy: ui.Proxy) =>
  proxy.kind === "cliproxyapi" && proxy.usedBy.length && proxy.accounts?.state === "ok" ? proxy.accounts.accounts : [];

function antigravitySummary(direct: readonly SidebarUsageAccount[], now: number): UsageSummaryRow[] {
  // agy usage --json reports quotas without an account identifier.
  const windows = new Map<string, SummaryWindow>();

  for (const { provider, usage } of direct)
    if (provider === Provider.ANTIGRAVITY)
      for (const reading of activeUsageWindows(usage, now)) {
        const left = percentRemaining(reading);

        if (left !== undefined) addScoped(windows, reading, left, usagePace(reading, now));
      }

  const window = [...windows.values()].sort(
    (a, b) => a.percentLeft - b.percentLeft || (resetMs(a) || Infinity) - (resetMs(b) || Infinity),
  )[0];

  if (!window) return [];

  const segments = ({ percentLeft, pace }: SummaryWindow): SummarySegment[] => [
    { units: 1, noLimit: false, percentLeft, expectedLeft: pace?.expectedLeft, summary: true },
  ];

  return [
    {
      provider: Provider.ANTIGRAVITY,
      name: "Antigravity",
      window,
      binding: undefined,
      segments: segments(window),
      shorter: [],
      scoped: [...windows]
        .sort(([, a], [, b]) => a.name.localeCompare(b.name))
        .map(([key, window]) => ({ key, window, segments: segments(window) })),
      fiveHourPlaceholder: [],
      extra: false,
      tone: usageTone(100 - window.percentLeft),
      word: window.percentLeft <= 10 ? "Low" : undefined,
    },
  ];
}

function lowestRemaining(lowest: SummaryWindow | undefined, reading: SummaryWindow) {
  if (!lowest || reading.percentLeft < lowest.percentLeft) return reading;

  if (reading.percentLeft > lowest.percentLeft) return lowest;

  return reading.resetsAt && (!lowest.resetsAt || timestampDate(reading.resetsAt) < timestampDate(lowest.resetsAt))
    ? reading
    : lowest;
}

function addScoped(
  windows: Map<string, SummaryWindow>,
  reading: ProviderUsageWindow,
  percentLeft: number,
  pace: SummaryWindow["pace"],
) {
  windows.set(
    reading.key,
    lowestRemaining(windows.get(reading.key), {
      limitKey: reading.key,
      name: usageWindowLabel(reading),
      minutes: reading.windowMinutes,
      percentLeft,
      resetsAt: reading.resetsAt,
      pace,
    }),
  );
}

const percentRemaining = ({ reached, usedPercent }: ProviderUsageWindow) =>
  reached ? 0 : usedPercent !== undefined && Number.isFinite(usedPercent) ? 100 - usedPercent : undefined;

/** Current account readings on the Providers page, grouped by their source. */
export function usageProxyLimits(proxies: readonly ui.Proxy[], now = Date.now()) {
  return proxies.flatMap((proxy) => {
    const accounts = supportedProxyAccounts(proxyAccounts(proxy)).filter(
      (account) => activeUsageWindows(account, now).length,
    );

    return accounts.length ? [{ proxy, accounts }] : [];
  });
}

/**
 * How much each provider has left, in one row: weighted proxy capacity (`proxy-capacity`) and direct instance
 * readings per window, keeping the lowest. Pure projection of cached data; never triggers reads.
 */
export function usageSummary(
  direct: readonly SidebarUsageAccount[],
  proxies: readonly ui.Proxy[],
  now = Date.now(),
): UsageSummaryRow[] {
  const accounts = proxies.flatMap(proxyAccounts);
  const groups = proxyCapacityGroups(accounts, now);

  const rows = providers.flatMap(({ provider, mark, name }): UsageSummaryRow[] => {
    const own = direct.filter((account) => account.provider === provider);
    const group = groups.find((item) => item.mark === mark);

    if (!own.length && !group) return [];
    const windows = new Map<number, SummaryWindow>();
    const scoped = new Map<string, SummaryWindow>();
    const columns = new Columns();

    for (const account of accounts)
      if (proxyAccountMark(account.provider) === mark && eligibleProxyAccount(account)) columns.include(account);

    // Lowest first, so an account in two proxy windows of the same length keeps that window's units.
    for (const window of group?.windows ?? []) {
      const minutes = minutesOf(window.key, window.windowMinutes);

      if (minutes !== undefined)
        for (const segment of window.segments)
          columns.record(segment.account, minutes, segment.units, segment.percentLeft, segment.expectedLeft);
      add(windows, window, window.percentLeft, window.pace);
    }

    for (const account of own) {
      columns.include(account);

      for (const window of activeUsageWindows(account.usage, now)) {
        const left = percentRemaining(window);

        if (left === undefined) continue;
        const minutes = minutesOf(window.key, window.windowMinutes);
        const pace = usagePace(window, now);

        if (minutes !== undefined) {
          add(windows, window, left, pace);
          columns.record(account, minutes, 1, left, pace?.expectedLeft);
        } else if (provider === Provider.CLAUDE && claudeScoped.has(window.key)) {
          addScoped(scoped, window, left, pace);
          columns.record(account, window.key, 1, left, pace?.expectedLeft);
        }
      }
    }

    const sorted = [...windows.values()].sort((a, b) => b.minutes - a.minutes);
    const scopes = [...scoped].sort(([, a], [, b]) => a.name.localeCompare(b.name));
    // Hermes lacks toSorted. Sort a copy to keep the detailed limits in name order.
    const [scopeKey, scopeWindow] = [...scopes].sort(([, a], [, b]) => a.percentLeft - b.percentLeft)[0] ?? [];
    const main = sorted[0] ?? scopeWindow;
    const mainKey = sorted[0]?.minutes ?? scopeKey;
    const lowest = sorted.slice(1).sort((a, b) => a.percentLeft - b.percentLeft)[0];
    const binding = main && lowest && lowest.percentLeft < main.percentLeft ? lowest : undefined;
    const left = binding?.percentLeft ?? main?.percentLeft;
    const extra = own.some((account) => account.usage.usingExtraUsage === true);
    const tone = usageTone(left === undefined ? 0 : 100 - left, extra);

    // A provider without a reading is a minor gap: Settings has the per-account detail.
    if (!main && !extra) return [];

    return [
      {
        provider,
        name,
        window: main,
        binding,
        segments: mainKey === undefined ? [] : columns.bar(mainKey, mainKey),
        fiveHourPlaceholder: sorted[0] ? columns.fiveHourPlaceholder(sorted[0], windows) : [],
        shorter: main
          ? sorted
              .slice(1)
              .reverse()
              .map((window) => ({
                key: String(window.minutes),
                window,
                segments: columns.bar(main.minutes, window.minutes),
              }))
          : [],
        scoped: scopes.map(([key, window]) => ({ key, window, segments: columns.bar(mainKey ?? key, key) })),
        extra,
        tone,
        word: extra ? "Extra usage" : left !== undefined && left <= 10 ? "Low" : undefined,
      },
    ];
  });

  return [...rows, ...antigravitySummary(direct, now)];
}

export function usageSummaryMeters(row: UsageSummaryRow) {
  const meters: { key: string; limitKey: string; window?: SummaryWindow; segments: readonly SummarySegment[] }[] = [];

  if (row.fiveHourPlaceholder.length)
    meters.push({ key: "five-hour", limitKey: "five_hour", segments: row.fiveHourPlaceholder });

  for (const meter of row.shorter) meters.push({ ...meter, limitKey: meter.window.limitKey });

  if (row.window && row.provider !== Provider.ANTIGRAVITY && !row.scoped.some(({ window }) => window === row.window))
    meters.push({ key: "main", limitKey: row.window.limitKey, window: row.window, segments: row.segments });

  for (const meter of row.scoped) meters.push({ ...meter, limitKey: meter.window.limitKey });

  return meters;
}

const whole = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });

/** The value of an individual account's column, including windows without a reading. */
export const segmentValueText = (segment: SummarySegment): string =>
  segment.percentLeft !== undefined
    ? `${whole.format(segment.percentLeft)}%`
    : segment.noLimit
      ? "No limit"
      : "No reading";

export const segmentUsageLabel = (segment: SummarySegment, index: number, period: string) =>
  segment.summary
    ? undefined
    : `Account ${index + 1}, ${period}, ${segmentValueText(segment)}${segment.percentLeft === undefined ? "" : " left"}`;

export const percentLeftText = (window?: SummaryWindow) =>
  window ? `${whole.format(window.percentLeft)}% left` : "No reading";

const limitText = (window: SummaryWindow, now: number) =>
  [window.name, percentLeftText(window), usageReset(window, true, now)].filter(Boolean).join(", ");

/** "3 accounts" beside the name when the bar is split; a single account needs no count. */
export const accountsText = (row: UsageSummaryRow) =>
  row.segments.length > 1 ? `${row.segments.length} accounts` : "";

/** Visible facts of a row in one sentence, for its accessible name and the trigger label. */
export function usageSummaryLabel(row: UsageSummaryRow, now = Date.now()) {
  const parts = [
    row.name,
    accountsText(row),
    row.window ? limitText(row.window, now) : "",
    row.fiveHourPlaceholder.length ? "5-hour: No reading" : "",
    ...row.shorter.map((meter) => limitText(meter.window, now)),
    ...(row.provider === Provider.CLAUDE
      ? row.scoped.flatMap(({ window }) => (window === row.window ? [] : [limitText(window, now)]))
      : []),
    row.word ?? "",
  ];

  return parts.filter(Boolean).join(", ");
}

/**
 * The sidebar indicator: one bar per row, filled like the row's bar in the popover (its main window). The tone
 * still follows a binding shorter window, as the row's "Low" word does.
 */
export const usageSummaryGlance = (rows: readonly UsageSummaryRow[], now = Date.now()): UsageGlance[] =>
  rows.map((row) => ({
    provider: row.provider,
    name: row.name,
    percentLeft: row.window?.percentLeft,
    tone: row.tone,
    label: usageSummaryLabel(row, now),
  }));

/** One short line per proxy in use whose accounts are not readable yet; per-account detail stays in Settings. */
export const usageSummaryNotes = (proxies: readonly ui.Proxy[]): UsageSummaryNote[] =>
  proxies.flatMap((proxy): UsageSummaryNote[] =>
    proxy.kind !== "cliproxyapi" || !proxy.usedBy.length || proxy.accounts?.state === "ok"
      ? []
      : proxy.accounts || !proxy.managementKeySet
        ? [{ proxyId: proxy.id, text: `Canopy can’t read accounts from “${proxy.name}”.`, checking: false }]
        : [{ proxyId: proxy.id, text: `Checking accounts from “${proxy.name}”…`, checking: true }],
  );
