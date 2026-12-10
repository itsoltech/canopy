import { create } from "@bufbuild/protobuf";
import { Provider, ui } from "@canopy/contracts";
import { accountText } from "./provider-accounts.ts";
import { isValidProviderLimitKey, resetMs, usageLimitKeyName, usageReset } from "./provider-usage.ts";
import { usageTone, type UsageGlance, type UsageTone } from "./sidebar-usage.ts";
import {
  percentLeftText,
  usageSummaryGlance,
  usageSummaryLabel,
  usageSummaryMeters,
  type SummaryMeter,
  type SummaryWindow,
  type UsageSummaryRow,
} from "./usage-summary.ts";

export const LIMIT_DISPLAY_PROVIDERS = [Provider.CLAUDE, Provider.CODEX, Provider.GROK, Provider.ANTIGRAVITY] as const;

const PROVIDER_ORDER = new Map<Provider, number>(LIMIT_DISPLAY_PROVIDERS.map((provider, index) => [provider, index]));

const PROVIDER_NAMES = new Map<Provider, string>([
  [Provider.CLAUDE, "Claude"],
  [Provider.CODEX, "Codex"],
  [Provider.GROK, "Grok"],
  [Provider.ANTIGRAVITY, "Antigravity"],
]);

const VALID_MODES = new Set<ui.ProviderLimitIndicatorMode>([
  ui.ProviderLimitIndicatorMode.AUTO,
  ui.ProviderLimitIndicatorMode.LOWEST,
  ui.ProviderLimitIndicatorMode.LIMIT,
  ui.ProviderLimitIndicatorMode.HIDDEN,
]);

const MAX_PROVIDERS = 16;
const MAX_LIMITS_PER_PROVIDER = 64;
const MAX_LABEL_LENGTH = 80;

export interface ProviderLimitEntry {
  readonly key: string;
  readonly name: string;
  readonly visible: boolean;
  readonly reported: boolean;
  readonly placeholder: boolean;
  readonly percentLeft: number | undefined;
  readonly resetText: string;
  readonly tone: UsageTone;
  readonly isIndicatorTarget: boolean;
}

export interface ProviderLimitGroup {
  readonly provider: Provider;
  readonly name: string;
  readonly indicatorMode: ui.ProviderLimitIndicatorMode;
  readonly indicatorLimitKey: string;
  readonly supportsDefaultVsLowest: boolean;
  readonly hasCustomRule: boolean;
  readonly visibleCount: number;
  readonly totalCount: number;
  readonly extra: boolean;
  readonly limits: readonly ProviderLimitEntry[];
}

export interface FilteredUsageSummary {
  readonly rows: UsageSummaryRow[];
  readonly glance: UsageGlance[];
}

export const providerLimitName = (provider: Provider): string => PROVIDER_NAMES.get(provider) ?? "Provider";

const sanitizeLabel = (label: string) => accountText(label).slice(0, MAX_LABEL_LENGTH);

export function validateProviderLimitsSettings(settings: ui.ProviderLimitsSettings): string | undefined {
  if (settings.providers.length > MAX_PROVIDERS) return "Too many provider limit rules.";
  const seenProviders = new Set<Provider>();

  for (const rule of settings.providers) {
    if (!PROVIDER_ORDER.has(rule.provider)) return "Unsupported provider in limit display settings.";

    if (seenProviders.has(rule.provider)) return "Each provider can appear only once in limit display settings.";
    seenProviders.add(rule.provider);

    if (!VALID_MODES.has(rule.indicatorMode)) return "Unknown sidebar indicator mode.";

    if (rule.hiddenLimitKeys.length > MAX_LIMITS_PER_PROVIDER) return "Too many hidden limits for one provider.";

    for (const key of rule.hiddenLimitKeys)
      if (!isValidProviderLimitKey(key, rule.provider)) return "Invalid limit key in hidden limits.";

    if (rule.indicatorMode === ui.ProviderLimitIndicatorMode.LIMIT) {
      if (!isValidProviderLimitKey(rule.indicatorLimitKey, rule.provider))
        return "Choose a valid limit for the sidebar indicator.";
    } else if (rule.indicatorLimitKey) {
      return "Indicator limit key is only used when selecting a specific limit.";
    }

    if (rule.knownLabels.length > MAX_LIMITS_PER_PROVIDER) return "Too many saved limit labels for one provider.";

    for (const entry of rule.knownLabels) {
      if (!isValidProviderLimitKey(entry.key, rule.provider)) return "Invalid limit key in saved labels.";

      if (!entry.label.trim() || entry.label.length > MAX_LABEL_LENGTH)
        return "Saved limit labels must be 1–80 characters.";
    }
  }

  return undefined;
}

export function normalizeProviderLimitsSettings(
  settings: ui.ProviderLimitsSettings | undefined,
): ui.ProviderLimitsSettings {
  if (!settings?.providers.length) return create(ui.ProviderLimitsSettingsSchema);
  const byProvider = new Map<Provider, ui.ProviderLimitDisplayRule>();

  for (const raw of settings.providers) {
    if (!PROVIDER_ORDER.has(raw.provider)) continue;
    const mode = VALID_MODES.has(raw.indicatorMode) ? raw.indicatorMode : ui.ProviderLimitIndicatorMode.AUTO;

    const effectiveMode =
      raw.provider === Provider.ANTIGRAVITY && mode === ui.ProviderLimitIndicatorMode.LOWEST
        ? ui.ProviderLimitIndicatorMode.AUTO
        : mode;

    const indicatorLimitKey =
      effectiveMode === ui.ProviderLimitIndicatorMode.LIMIT &&
      isValidProviderLimitKey(raw.indicatorLimitKey, raw.provider)
        ? raw.indicatorLimitKey
        : "";

    const finalMode =
      effectiveMode === ui.ProviderLimitIndicatorMode.LIMIT && !indicatorLimitKey
        ? ui.ProviderLimitIndicatorMode.AUTO
        : effectiveMode;

    const hiddenLimitKeys = [
      ...new Set(raw.hiddenLimitKeys.filter((key) => isValidProviderLimitKey(key, raw.provider))),
    ].slice(0, MAX_LIMITS_PER_PROVIDER);

    if (!hiddenLimitKeys.length && finalMode === ui.ProviderLimitIndicatorMode.AUTO) continue;

    const referenced = new Set<string>(hiddenLimitKeys);

    if (indicatorLimitKey) referenced.add(indicatorLimitKey);
    const labelMap = new Map<string, string>();

    for (const entry of raw.knownLabels) {
      if (!referenced.has(entry.key) || !isValidProviderLimitKey(entry.key, raw.provider)) continue;
      const clean = sanitizeLabel(entry.label);

      if (clean) labelMap.set(entry.key, clean);
    }

    byProvider.set(
      raw.provider,
      create(ui.ProviderLimitDisplayRuleSchema, {
        provider: raw.provider,
        hiddenLimitKeys,
        indicatorMode: finalMode,
        indicatorLimitKey,
        knownLabels: [...labelMap.entries()]
          .slice(0, MAX_LIMITS_PER_PROVIDER)
          .map(([key, label]) => create(ui.SavedProviderLimitLabelSchema, { key, label })),
      }),
    );
  }

  const providers = [...byProvider.values()].sort(
    (a, b) => (PROVIDER_ORDER.get(a.provider) ?? 99) - (PROVIDER_ORDER.get(b.provider) ?? 99),
  );

  return create(ui.ProviderLimitsSettingsSchema, { providers });
}

export const hasCustomProviderLimits = (settings: ui.ProviderLimitsSettings | undefined): boolean =>
  normalizeProviderLimitsSettings(settings).providers.length > 0;

function lowestWindow(windows: readonly SummaryWindow[]): SummaryWindow | undefined {
  return [...windows].sort(
    (a, b) => a.percentLeft - b.percentLeft || (resetMs(a) || Infinity) - (resetMs(b) || Infinity),
  )[0];
}

function filterRow(row: UsageSummaryRow, hidden: ReadonlySet<string>): UsageSummaryRow | undefined {
  if (!hidden.size) return row;

  if (row.provider === Provider.ANTIGRAVITY) {
    const scoped = row.scoped.filter((meter) => !hidden.has(meter.window.limitKey));
    const lowest = lowestWindow(scoped.map((meter) => meter.window));

    if (!lowest) return undefined;

    const lowestSegments = scoped.find((meter) => meter.window === lowest)?.segments ?? [];

    return {
      ...row,
      window: lowest,
      binding: undefined,
      segments: lowestSegments,
      shorter: [],
      scoped,
      fiveHourPlaceholder: [],
      tone: usageTone(100 - lowest.percentLeft),
      word: lowest.percentLeft <= 10 ? "Low" : undefined,
    };
  }

  const hasRawMeters = Boolean(row.window || row.fiveHourPlaceholder.length || row.shorter.length || row.scoped.length);

  if (!hasRawMeters) return row.extra ? row : undefined;

  const mainIsGeneral = Boolean(row.window && !row.scoped.some(({ window }) => window === row.window));

  const generalMeters: SummaryMeter[] = [
    ...row.shorter,
    ...(mainIsGeneral && row.window ? [{ key: "main", window: row.window, segments: row.segments }] : []),
  ].filter((meter) => !hidden.has(meter.window.limitKey));

  const scoped = row.scoped.filter((meter) => !hidden.has(meter.window.limitKey));
  const fiveHourPlaceholder = hidden.has("five_hour") ? [] : row.fiveHourPlaceholder;

  const sortedGeneral = [...generalMeters].sort((a, b) => b.window.minutes - a.window.minutes);
  const lowestScoped = [...scoped].sort((a, b) => a.window.percentLeft - b.window.percentLeft)[0];
  const mainMeter = sortedGeneral[0] ?? lowestScoped;

  if (!mainMeter && !fiveHourPlaceholder.length) return undefined;

  const shorter = sortedGeneral.slice(1).reverse();

  const lowestShorter = sortedGeneral.slice(1).sort((a, b) => a.window.percentLeft - b.window.percentLeft)[0]?.window;

  const binding =
    mainMeter && lowestShorter && lowestShorter.percentLeft < mainMeter.window.percentLeft ? lowestShorter : undefined;

  const left = binding?.percentLeft ?? mainMeter?.window.percentLeft;
  const tone = usageTone(left === undefined ? 0 : 100 - left, row.extra);

  return {
    ...row,
    window: mainMeter?.window,
    binding,
    segments: mainMeter?.segments ?? fiveHourPlaceholder,
    shorter,
    scoped,
    fiveHourPlaceholder,
    tone,
    word: row.extra ? "Extra usage" : left !== undefined && left <= 10 ? "Low" : undefined,
  };
}

function glanceForRow(
  raw: UsageSummaryRow,
  filtered: UsageSummaryRow | undefined,
  rule: ui.ProviderLimitDisplayRule | undefined,
  now: number,
): UsageGlance | undefined {
  const mode = rule?.indicatorMode ?? ui.ProviderLimitIndicatorMode.AUTO;

  if (mode === ui.ProviderLimitIndicatorMode.HIDDEN) return undefined;

  if (mode === ui.ProviderLimitIndicatorMode.LIMIT) {
    const key = rule?.indicatorLimitKey ?? "";
    const target = usageSummaryMeters(raw).find((meter) => meter.limitKey === key && meter.window !== undefined);

    if (!target?.window) return undefined;
    const { window } = target;

    return {
      provider: raw.provider,
      name: raw.name,
      percentLeft: window.percentLeft,
      tone: usageTone(100 - window.percentLeft, false),
      label: [raw.name, window.name, percentLeftText(window), usageReset(window, true, now)].filter(Boolean).join(", "),
    };
  }

  if (!filtered) return undefined;

  if (mode === ui.ProviderLimitIndicatorMode.LOWEST) {
    const windows = usageSummaryMeters(filtered).flatMap((meter) => (meter.window ? [meter.window] : []));
    const lowest = lowestWindow(windows);

    if (!lowest && !filtered.extra) return undefined;

    return {
      provider: filtered.provider,
      name: filtered.name,
      percentLeft: lowest?.percentLeft,
      tone: usageTone(lowest ? 100 - lowest.percentLeft : 0, filtered.extra),
      label: usageSummaryLabel(filtered, now),
    };
  }

  if (filtered.window === undefined && !filtered.extra) return undefined;

  return {
    provider: filtered.provider,
    name: filtered.name,
    percentLeft: filtered.window?.percentLeft,
    tone: filtered.tone,
    label: usageSummaryLabel(filtered, now),
  };
}

/** Applies owner limit visibility and sidebar bar selection without mutating raw summary readings. */
export function applyProviderLimits(
  rawRows: readonly UsageSummaryRow[],
  settings: ui.ProviderLimitsSettings | undefined,
  now = Date.now(),
): FilteredUsageSummary {
  if (!settings?.providers.length) return { rows: [...rawRows], glance: usageSummaryGlance(rawRows, now) };
  const rules = new Map(settings.providers.map((rule) => [rule.provider, rule] as const));
  const rows: UsageSummaryRow[] = [];
  const glance: UsageGlance[] = [];

  for (const raw of rawRows) {
    const rule = rules.get(raw.provider);
    const hidden = new Set(rule?.hiddenLimitKeys ?? []);
    const filtered = filterRow(raw, hidden);

    if (filtered) rows.push(filtered);
    const item = glanceForRow(raw, filtered, rule, now);

    if (item) glance.push(item);
  }

  return { rows, glance };
}

/** Full per-provider limit catalog for Settings → Providers → Limits (live readings + saved rules). */
export function providerLimitCatalog(
  rawRows: readonly UsageSummaryRow[],
  settings: ui.ProviderLimitsSettings | undefined,
  now = Date.now(),
): ProviderLimitGroup[] {
  const rowByProvider = new Map(rawRows.map((row) => [row.provider, row] as const));
  const ruleByProvider = new Map((settings?.providers ?? []).map((rule) => [rule.provider, rule] as const));

  return LIMIT_DISPLAY_PROVIDERS.flatMap((provider): ProviderLimitGroup[] => {
    const raw = rowByProvider.get(provider);
    const rule = ruleByProvider.get(provider);

    if (!raw && !rule) return [];

    const hidden = new Set(rule?.hiddenLimitKeys ?? []);
    const knownLabels = new Map((rule?.knownLabels ?? []).map((entry) => [entry.key, entry.label] as const));
    const indicatorMode = rule?.indicatorMode ?? ui.ProviderLimitIndicatorMode.AUTO;

    const indicatorLimitKey =
      indicatorMode === ui.ProviderLimitIndicatorMode.LIMIT ? (rule?.indicatorLimitKey ?? "") : "";

    const seen = new Set<string>();
    const limits: ProviderLimitEntry[] = [];

    for (const meter of raw ? usageSummaryMeters(raw) : []) {
      const key = meter.limitKey;

      if (seen.has(key)) continue;
      seen.add(key);
      const reading = meter.window;

      limits.push({
        key,
        name: reading?.name ?? usageLimitKeyName(key),
        visible: !hidden.has(key),
        reported: true,
        placeholder: reading === undefined,
        percentLeft: reading?.percentLeft,
        resetText: reading ? usageReset(reading, true, now) : "",
        tone: reading ? usageTone(100 - reading.percentLeft) : "neutral",
        isIndicatorTarget: indicatorMode === ui.ProviderLimitIndicatorMode.LIMIT && indicatorLimitKey === key,
      });
    }

    const rememberedKeys = [...(rule?.hiddenLimitKeys ?? []), ...(indicatorLimitKey ? [indicatorLimitKey] : [])];

    for (const key of rememberedKeys) {
      if (seen.has(key) || !isValidProviderLimitKey(key, provider)) continue;
      seen.add(key);

      limits.push({
        key,
        name: knownLabels.get(key) || usageLimitKeyName(key),
        visible: !hidden.has(key),
        reported: false,
        placeholder: false,
        percentLeft: undefined,
        resetText: "",
        tone: "neutral",
        isIndicatorTarget: indicatorMode === ui.ProviderLimitIndicatorMode.LIMIT && indicatorLimitKey === key,
      });
    }

    return [
      {
        provider,
        name: raw?.name ?? providerLimitName(provider),
        indicatorMode,
        indicatorLimitKey,
        supportsDefaultVsLowest: provider !== Provider.ANTIGRAVITY,
        hasCustomRule: Boolean(rule),
        visibleCount: limits.filter((entry) => entry.visible).length,
        totalCount: limits.length,
        extra: raw?.extra ?? false,
        limits,
      },
    ];
  });
}

function updateRule(
  settings: ui.ProviderLimitsSettings | undefined,
  provider: Provider,
  mutate: (current: ui.ProviderLimitDisplayRule) => ui.ProviderLimitDisplayRule,
): ui.ProviderLimitsSettings {
  const normalized = normalizeProviderLimitsSettings(settings);
  const existing = normalized.providers.find((rule) => rule.provider === provider);

  const base = existing ?? create(ui.ProviderLimitDisplayRuleSchema, { provider });
  const updated = mutate(base);
  const others = normalized.providers.filter((rule) => rule.provider !== provider);

  return normalizeProviderLimitsSettings(create(ui.ProviderLimitsSettingsSchema, { providers: [...others, updated] }));
}

function withSavedLabel(
  labels: readonly ui.SavedProviderLimitLabel[],
  key: string,
  label: string | undefined,
): ui.SavedProviderLimitLabel[] {
  const clean = label ? sanitizeLabel(label) : "";

  if (!clean) return [...labels];

  return [
    ...labels.filter((entry) => entry.key !== key),
    create(ui.SavedProviderLimitLabelSchema, { key, label: clean }),
  ];
}

export function setProviderLimitVisible(
  settings: ui.ProviderLimitsSettings | undefined,
  provider: Provider,
  limitKey: string,
  visible: boolean,
  label?: string,
): ui.ProviderLimitsSettings {
  return updateRule(settings, provider, (current) =>
    create(ui.ProviderLimitDisplayRuleSchema, {
      ...current,
      hiddenLimitKeys: visible
        ? current.hiddenLimitKeys.filter((key) => key !== limitKey)
        : [...new Set([...current.hiddenLimitKeys, limitKey])],
      knownLabels: visible ? current.knownLabels : withSavedLabel(current.knownLabels, limitKey, label),
    }),
  );
}

export function setProviderLimitIndicator(
  settings: ui.ProviderLimitsSettings | undefined,
  provider: Provider,
  mode: ui.ProviderLimitIndicatorMode,
  limitKey = "",
  label?: string,
): ui.ProviderLimitsSettings {
  return updateRule(settings, provider, (current) =>
    create(ui.ProviderLimitDisplayRuleSchema, {
      ...current,
      indicatorMode: mode,
      indicatorLimitKey: mode === ui.ProviderLimitIndicatorMode.LIMIT ? limitKey : "",
      knownLabels:
        mode === ui.ProviderLimitIndicatorMode.LIMIT && limitKey
          ? withSavedLabel(current.knownLabels, limitKey, label)
          : current.knownLabels,
    }),
  );
}

export function resetProviderLimitRule(
  settings: ui.ProviderLimitsSettings | undefined,
  provider: Provider,
): ui.ProviderLimitsSettings {
  const normalized = normalizeProviderLimitsSettings(settings);

  return normalizeProviderLimitsSettings(
    create(ui.ProviderLimitsSettingsSchema, {
      providers: normalized.providers.filter((rule) => rule.provider !== provider),
    }),
  );
}
