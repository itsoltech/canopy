import { Provider, ProviderProfileKind, type ProviderUsageSnapshot, type ui } from "@canopy/contracts";
import { activeUsageWindows, usageBillingNotice } from "./provider-usage.ts";

export type UsageTone = "neutral" | "warning" | "danger" | "extra";

export interface SidebarUsageAccount {
  readonly key: string;
  readonly provider: Provider;
  readonly label: string;
  readonly computer: string;
  readonly usage: ProviderUsageSnapshot;
}

export interface UsageGlance {
  readonly provider: Provider;
  readonly name: string;
  /** Share of the main (longest general) window still available, 0–100; `tone` covers a binding shorter one. */
  readonly percentLeft: number | undefined;
  readonly tone: UsageTone;
  readonly label: string;
}

export function usageTone(percent: number, extra = false): UsageTone {
  return extra ? "extra" : percent >= 90 ? "danger" : percent >= 70 ? "warning" : "neutral";
}

/** Worker overview is the only source; disabled and proxy instances do not contribute. */
export function sidebarUsageAccounts(workers: readonly ui.Worker[], now = Date.now()): SidebarUsageAccount[] {
  const accounts = new Map<string, SidebarUsageAccount>();

  for (const worker of workers)
    for (const instance of worker.providerInstances) {
      const { usage, harness, account } = instance;

      if (!instance.enabled || instance.kind === ProviderProfileKind.CLIPROXYAPI || !usage) continue;

      const key = `${worker.id}:${harness}:${instance.id}`;
      const codexKey = harness === Provider.CODEX && usage.codexQuota?.accountKey;

      if (harness === Provider.CODEX && (account?.state === "signed_out" || account?.state === "expired")) continue;
      const group = codexKey ? `codex:${codexKey}` : key;
      const previous = accounts.get(group)?.usage.observedAt;
      const current = usage.observedAt;

      if (
        previous &&
        (!current ||
          current.seconds < previous.seconds ||
          (current.seconds === previous.seconds && current.nanos <= previous.nanos))
      )
        continue;
      accounts.set(group, {
        key,
        provider: harness,
        label: instance.label || (instance.id === "native" ? "Device login" : instance.id),
        computer: worker.name || worker.hostname,
        usage,
      });
    }

  return [...accounts.values()].filter(
    ({ usage }) => activeUsageWindows(usage, now).length || usageBillingNotice(usage, now),
  );
}

/** One worst-window bar per provider; paid activity outranks a plan percentage. */
export function sidebarUsageGlance(accounts: readonly SidebarUsageAccount[], now = Date.now()): UsageGlance[] {
  const providers = [
    { provider: Provider.CLAUDE, name: "Claude" },
    { provider: Provider.CODEX, name: "Codex" },
    { provider: Provider.GROK, name: "Grok" },
    { provider: Provider.ANTIGRAVITY, name: "Antigravity" },
  ];

  return providers.flatMap(({ provider, name }) => {
    const rows = accounts.filter((account) => account.provider === provider);

    if (!rows.length) return [];
    const windows = rows.flatMap((account) => activeUsageWindows(account.usage, now));

    const percentages = windows.flatMap((window) =>
      window.reached ? [100] : window.usedPercent === undefined ? [] : [window.usedPercent],
    );

    const percent = percentages.length ? Math.max(...percentages) : undefined;
    const percentLeft = percent === undefined ? undefined : 100 - percent;
    const extra = rows.some((account) => account.usage.usingExtraUsage === true);

    const formatted =
      percentLeft === undefined
        ? undefined
        : new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(percentLeft);

    const tone = usageTone(percent ?? 0, extra);

    return [
      {
        provider,
        name,
        percentLeft,
        tone,
        label: extra
          ? `${name}: extra usage active`
          : formatted === undefined
            ? `${name}: usage reported`
            : `${name}: ${formatted}% left`,
      },
    ];
  });
}
