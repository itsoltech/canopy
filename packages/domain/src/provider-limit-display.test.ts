import { describe, expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { Provider, ProviderUsageSnapshotSchema, ui } from "@canopy/contracts";
import { sidebarUsageAccounts } from "./sidebar-usage.ts";
import { usageSummary, usageSummaryMeters } from "./usage-summary.ts";
import {
  applyProviderLimits,
  normalizeProviderLimitsSettings,
  providerLimitCatalog,
  resetProviderLimitRule,
  setProviderLimitIndicator,
  setProviderLimitVisible,
  validateProviderLimitsSettings,
} from "./provider-limit-display.ts";

const now = 1_800_000_000_000;
const future = timestampFromMs(now + 3_600_000);
const agy5h = "antigravity_quota_aaaaaaaaaaaaaaaaaaaaaaaa";
const agy7d = "antigravity_quota_bbbbbbbbbbbbbbbbbbbbbbbb";
const agyOther = "antigravity_quota_cccccccccccccccccccccccc";

function sampleRows() {
  const workers = [
    create(ui.WorkerSchema, {
      id: "w1",
      name: "Studio",
      providerInstances: [
        {
          id: "native",
          harness: Provider.CLAUDE,
          enabled: true,
          usage: create(ProviderUsageSnapshotSchema, {
            windows: [
              { key: "five_hour", usedPercent: 95, resetsAt: future },
              { key: "seven_day", usedPercent: 40, resetsAt: future },
              { key: "seven_day_opus", usedPercent: 20, resetsAt: future },
            ],
          }),
        },
        {
          id: "native",
          harness: Provider.ANTIGRAVITY,
          enabled: true,
          usage: create(ProviderUsageSnapshotSchema, {
            windows: [
              {
                key: agy5h,
                label: "Claude and GPT models · Five Hour Limit Remaining",
                usedPercent: 10,
                resetsAt: future,
              },
              {
                key: agy7d,
                label: "Claude and GPT models · Weekly Limit Remaining",
                usedPercent: 25,
                resetsAt: future,
              },
              { key: agyOther, label: "Other models · Weekly Limit Remaining", usedPercent: 96, resetsAt: future },
            ],
          }),
        },
      ],
    }),
  ];

  return usageSummary(sidebarUsageAccounts(workers, now), [], now);
}

describe("provider limit display settings", () => {
  test("hiding a limit removes it from the popover and excludes it from AUTO tone and Antigravity lowest", () => {
    const raw = sampleRows();
    let settings = setProviderLimitVisible(undefined, Provider.CLAUDE, "five_hour", false, "5-hour");
    settings = setProviderLimitVisible(
      settings,
      Provider.ANTIGRAVITY,
      agyOther,
      false,
      "Other models · Weekly Limit Remaining",
    );

    const { rows, glance } = applyProviderLimits(raw, settings, now);

    const claude = rows.find((row) => row.provider === Provider.CLAUDE)!;
    expect(usageSummaryMeters(claude).map((meter) => meter.limitKey)).toEqual(["seven_day", "seven_day_opus"]);
    expect(claude.tone).toBe("neutral");
    expect(claude.binding).toBeUndefined();

    const claudeBar = glance.find((item) => item.provider === Provider.CLAUDE)!;
    expect(claudeBar.percentLeft).toBe(60);
    expect(claudeBar.tone).toBe("neutral");

    const agy = rows.find((row) => row.provider === Provider.ANTIGRAVITY)!;
    expect(usageSummaryMeters(agy).map((meter) => meter.limitKey)).toEqual([agy5h, agy7d]);

    const agyBar = glance.find((item) => item.provider === Provider.ANTIGRAVITY)!;
    expect(agyBar.percentLeft).toBe(75);
    expect(agyBar.tone).toBe("neutral");
  });

  test("LOWEST mode tracks lowest visible limit, HIDDEN omits only the footer bar", () => {
    const raw = sampleRows();
    let settings = setProviderLimitIndicator(undefined, Provider.CLAUDE, ui.ProviderLimitIndicatorMode.LOWEST);
    settings = setProviderLimitIndicator(settings, Provider.ANTIGRAVITY, ui.ProviderLimitIndicatorMode.HIDDEN);

    const { rows, glance } = applyProviderLimits(raw, settings, now);
    expect(rows.map((row) => row.provider)).toEqual([Provider.CLAUDE, Provider.ANTIGRAVITY]);
    expect(glance.map((item) => item.provider)).toEqual([Provider.CLAUDE]);
    expect(glance[0]?.percentLeft).toBe(5);
    expect(glance[0]?.tone).toBe("danger");
  });

  test("LIMIT mode drives width and tone strictly from the selected limit even if hidden from popover or extra usage is active", () => {
    const workers = [
      create(ui.WorkerSchema, {
        id: "w1",
        name: "Studio",
        providerInstances: [
          {
            id: "native",
            harness: Provider.CLAUDE,
            enabled: true,
            usage: create(ProviderUsageSnapshotSchema, {
              usingExtraUsage: true,
              windows: [
                { key: "five_hour", usedPercent: 100, reached: true, resetsAt: future },
                { key: "seven_day", usedPercent: 20, resetsAt: future },
              ],
            }),
          },
        ],
      }),
    ];

    const raw = usageSummary(sidebarUsageAccounts(workers, now), [], now);
    // Hide all Claude limits from popover, but pin Weekly to the sidebar bar.
    let settings = setProviderLimitVisible(undefined, Provider.CLAUDE, "five_hour", false);
    settings = setProviderLimitVisible(settings, Provider.CLAUDE, "seven_day", false);
    settings = setProviderLimitIndicator(settings, Provider.CLAUDE, ui.ProviderLimitIndicatorMode.LIMIT, "seven_day");

    const { rows, glance } = applyProviderLimits(raw, settings, now);
    expect(rows).toHaveLength(0);
    expect(glance).toHaveLength(1);
    expect(glance[0]).toMatchObject({ provider: Provider.CLAUDE, percentLeft: 80, tone: "neutral" });
    expect(glance[0]?.label).toContain("Weekly");
    expect(glance[0]?.label).toContain("80% left");
  });

  test("five-hour placeholder can be hidden and never counts as a numeric reading for LIMIT or AUTO", () => {
    const proxies = [
      create(ui.ProxySchema, {
        id: "p1",
        name: "Team",
        kind: "cliproxyapi",
        usedBy: ["claude/a"],
        accounts: create(ui.ProxyAccountsSchema, {
          state: "ok",
          total: 2,
          accounts: [
            {
              provider: "claude",
              status: "active",
              plan: ui.ProxyAccountPlan.PRO,
              windows: [{ key: "seven_day", usedPercent: 30, resetsAt: future }],
            },
            {
              provider: "claude",
              status: "active",
              plan: ui.ProxyAccountPlan.MAX_20X,
              windows: [{ key: "seven_day", usedPercent: 10, resetsAt: future }],
            },
          ],
        }),
      }),
    ];

    const raw = usageSummary([], proxies, now);
    expect(raw[0]?.fiveHourPlaceholder).toHaveLength(2);

    // Pinning five_hour when only a placeholder exists produces no glance bar.
    const pinnedPlaceholder = setProviderLimitIndicator(
      undefined,
      Provider.CLAUDE,
      ui.ProviderLimitIndicatorMode.LIMIT,
      "five_hour",
    );

    expect(applyProviderLimits(raw, pinnedPlaceholder, now).glance).toHaveLength(0);

    // Hiding seven_day leaves only the five-hour placeholder in the popover, but no glance bar.
    const onlyPlaceholder = setProviderLimitVisible(undefined, Provider.CLAUDE, "seven_day", false);
    const filtered = applyProviderLimits(raw, onlyPlaceholder, now);
    expect(filtered.rows).toHaveLength(1);
    expect(usageSummaryMeters(filtered.rows[0]!).map((meter) => meter.limitKey)).toEqual(["five_hour"]);
    expect(filtered.glance).toHaveLength(0);

    // Hiding five_hour removes the placeholder row cleanly.
    const hiddenPlaceholder = setProviderLimitVisible(undefined, Provider.CLAUDE, "five_hour", false);
    expect(
      usageSummaryMeters(applyProviderLimits(raw, hiddenPlaceholder, now).rows[0]!).map((m) => m.limitKey),
    ).toEqual(["seven_day"]);
  });

  test("catalog preserves remembered labels when a hidden pool is offline and prunes defaults cleanly", () => {
    const raw = sampleRows();

    const saved = setProviderLimitVisible(
      undefined,
      Provider.ANTIGRAVITY,
      "antigravity_quota_dddddddddddddddddddddddd",
      false,
      "Archived pool · Weekly Limit Remaining",
    );

    const catalog = providerLimitCatalog(raw, saved, now);
    const agy = catalog.find((group) => group.provider === Provider.ANTIGRAVITY)!;
    const remembered = agy.limits.find((entry) => entry.key === "antigravity_quota_dddddddddddddddddddddddd")!;
    expect(remembered).toMatchObject({
      name: "Archived pool · Weekly Limit Remaining",
      visible: false,
      reported: false,
    });

    // Re-enabling drops both the hidden key, its saved label, and the empty rule.
    const restored = setProviderLimitVisible(saved, Provider.ANTIGRAVITY, remembered.key, true);
    expect(restored.providers).toEqual([]);
    expect(resetProviderLimitRule(saved, Provider.ANTIGRAVITY).providers).toEqual([]);
  });

  test("validation rejects duplicate providers, invalid keys, and mismatched indicator keys", () => {
    const duplicate = create(ui.ProviderLimitsSettingsSchema, {
      providers: [
        { provider: Provider.CLAUDE, hiddenLimitKeys: ["five_hour"] },
        { provider: Provider.CLAUDE, hiddenLimitKeys: ["seven_day"] },
      ],
    });

    expect(validateProviderLimitsSettings(duplicate)).toContain("only once");

    const crossProviderAgy = create(ui.ProviderLimitsSettingsSchema, {
      providers: [{ provider: Provider.CLAUDE, hiddenLimitKeys: [agy5h] }],
    });

    expect(validateProviderLimitsSettings(crossProviderAgy)).toContain("Invalid limit key");

    const missingKey = create(ui.ProviderLimitsSettingsSchema, {
      providers: [{ provider: Provider.CLAUDE, indicatorMode: ui.ProviderLimitIndicatorMode.LIMIT }],
    });

    expect(validateProviderLimitsSettings(missingKey)).toContain("valid limit");

    const strayKey = create(ui.ProviderLimitsSettingsSchema, {
      providers: [
        {
          provider: Provider.CLAUDE,
          indicatorMode: ui.ProviderLimitIndicatorMode.AUTO,
          indicatorLimitKey: "seven_day",
        },
      ],
    });

    expect(validateProviderLimitsSettings(strayKey)).toContain("only used");

    const valid = normalizeProviderLimitsSettings(
      setProviderLimitIndicator(
        setProviderLimitVisible(undefined, Provider.ANTIGRAVITY, agyOther, false, "Other models"),
        Provider.ANTIGRAVITY,
        ui.ProviderLimitIndicatorMode.LOWEST,
      ),
    );

    expect(valid.providers[0]?.indicatorMode).toBe(ui.ProviderLimitIndicatorMode.AUTO);
    expect(validateProviderLimitsSettings(valid)).toBeUndefined();
  });
});
