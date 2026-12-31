import { describe, expect, test } from "bun:test";
import { toJson } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { ui } from "@canopy/contracts";
import { proxyAccount, proxyAccountsOf, secretRedactor } from "./management.ts";
import { usageWindowName, usageReset } from "@canopy/domain/provider-usage";
import { proxyCapacityGroups } from "@canopy/domain/proxy-capacity";

const observed = "2026-11-14T10:00:00Z";
const now = Date.parse(observed);

const account = (signals: Record<string, string>) =>
  proxyAccount({ provider: "codex", quota: { observed_at: observed, signals } }, now);

describe("proxy account observations", () => {
  test("model observations decode independently and choose a complete latest reading per window", () => {
    const quota = (observed_at: string, utilization: string, reset: string) => ({
      observed_at,
      signals: {
        "Anthropic-Ratelimit-Unified-7d-Utilization": utilization,
        "Anthropic-Ratelimit-Unified-7d-Reset": reset,
      },
    });

    const parsed = proxyAccountsOf(
      [
        {
          provider: "claude",
          quota: {
            ...quota("2026-11-14T09:00:00Z", "0.55", "1794823200"),
            signals: {
              ...quota("", "0.55", "1794823200").signals,
              "anthropic-ratelimit-unified-5h-utilization": "0.22",
              "anthropic-ratelimit-unified-5h-reset": "1794661200",
            },
          },
          model_quotas: {
            opus: quota(observed, "0.83", "1794909600"),
            older: quota("2026-11-14T08:00:00Z", "0.95", "1794823200"),
            malformed: { signals: { invalid: 123 } },
            missing: null,
          },
        },
      ],
      now,
    );

    expect(parsed).toHaveLength(1);
    expect(
      parsed[0]?.windows.map((window) => [
        window.key,
        window.usedPercent,
        window.resetsAt?.seconds,
        window.observedAt && timestampDate(window.observedAt).toISOString(),
      ]),
    ).toEqual([
      ["seven_day", 83, 1794909600n, "2026-11-14T10:00:00.000Z"],
      ["five_hour", 22, 1794661200n, "2026-11-14T09:00:00.000Z"],
    ]);

    // A later reset or manual refill must be able to lower usage, including all the way to zero.
    const reset = proxyAccount({
      quota: quota(observed, "0", "1795255200"),
      model_quotas: { older: quota("2026-11-14T09:00:00Z", "0.95", "1794823200") },
    });

    expect(reset.windows[0]?.usedPercent).toBe(0);
    expect(reset.windows[0]?.resetsAt?.seconds).toBe(1795255200n);

    for (const entries of [
      [quota("", "0.55", "1794823200"), quota("", "0.83", "1794823200")],
      [quota(observed, "0.55", "1794823200"), quota(observed, "0.83", "1794823200")],
    ]) {
      for (const order of [entries, entries.toReversed()]) {
        const account = proxyAccount({ model_quotas: Object.fromEntries(order.map((value, index) => [index, value])) });

        expect(account.windows[0]?.usedPercent).toBe(83);
        expect(account.windows[0]?.observedAt?.seconds).toBe(entries[0]?.observed_at ? BigInt(now / 1000) : undefined);
      }
    }
  });

  test("Codex epochs, relative seconds and Claude epochs resolve to realistic reset times", () => {
    const codex = account({
      "x-codex-primary-used-percent": "47",
      "x-codex-primary-window-minutes": "10080",
      "x-codex-primary-reset-at": "1794823200",
      "x-codex-secondary-used-percent": "19",
      "x-codex-secondary-window-minutes": "300",
      "x-codex-secondary-reset-after-seconds": "10800",
    });

    const claude = account({
      "anthropic-ratelimit-unified-5h-utilization": "0.19",
      "anthropic-ratelimit-unified-5h-reset": "1794661200",
      "anthropic-ratelimit-unified-7d-utilization": "0.47",
      "anthropic-ratelimit-unified-7d-reset": "1794823200",
    });

    expect(codex.windows.map((w) => [w.resetsAt?.seconds, usageReset(w, true, now)])).toEqual([
      [1794823200n, "Resets in 2 d 0 h"],
      [1794661200n, "Resets in 3 h"],
    ]);
    expect(codex.windows.map((w) => w.observedAt?.seconds)).toEqual([BigInt(now / 1000), undefined]);
    expect(claude.windows.map((w) => [w.resetsAt?.seconds, usageReset(w, true, now)])).toEqual([
      [1794661200n, "Resets in 3 h"],
      [1794823200n, "Resets in 2 d 0 h"],
    ]);
  });

  test("implausible resets are unknown, including millisecond epochs and the old review fixture", () => {
    for (const reset of ["4070908800", "1794661200000", String(now / 1000 + 401 * 86400)]) {
      expect(
        account({ "x-codex-primary-used-percent": "47", "x-codex-primary-reset-at": reset }).windows[0]?.resetsAt,
      ).toBeUndefined();
      expect(
        account({ "anthropic-ratelimit-unified-7d-utilization": "0.47", "anthropic-ratelimit-unified-7d-reset": reset })
          .windows[0]?.resetsAt,
      ).toBeUndefined();
    }

    expect(
      account({ "x-codex-primary-used-percent": "47", "x-codex-primary-reset-after-seconds": String(401 * 86400) })
        .windows[0]?.resetsAt,
    ).toBeUndefined();

    const boundary = account({
      "x-codex-primary-used-percent": "47",
      "x-codex-primary-reset-after-seconds": String(400 * 86400),
    }).windows[0]!;

    expect(boundary.resetsAt).toBeDefined();

    const cached = { ...boundary, resetsAt: { ...boundary.resetsAt!, seconds: 4070908800n } };

    expect(usageReset(cached, true, now)).toBe("");
    expect(usageReset(cached, false, now)).toBe("");
  });

  test("weekly-only Codex plans do not gain a phantom secondary window", () => {
    // CLIProxyAPI's codex.rate_limits fixture: primary=10080, secondary=null.
    // HTTP snapshots can additionally contain a zero secondary watermark without a period or reset.
    for (const duration of [undefined, "", "NaN", "0"]) {
      const parsed = account({
        "X-Codex-Primary-Used-Percent": "48",
        "X-Codex-Primary-Window-Minutes": "10080",
        "X-Codex-Primary-Reset-After-Seconds": "523210",
        "X-Codex-Secondary-Used-Percent": "0",
        ...(duration !== undefined && { "X-Codex-Secondary-Window-Minutes": duration }),
      });

      expect(parsed.windows.map((w) => [w.key, w.usedPercent])).toEqual([["seven_day", 48]]);
      expect(parsed.windows[0]?.resetsAt?.seconds).toBe(1794650400n + 523210n);
    }
  });

  test("duration, not slot order, names daily, weekly, monthly and custom limits", () => {
    for (const [minutes, label] of [
      [300, "5-hour"],
      [1440, "Daily"],
      [10080, "Weekly"],
      [43200, "Monthly"],
      [120, "2-hour"],
    ] as const) {
      const parsed = account({
        "x-codex-secondary-used-percent": "0",
        "x-codex-secondary-window-minutes": String(minutes),
        "x-codex-secondary-reset-at": "1794661200",
      });

      const window = parsed.windows[0]!;
      expect(usageWindowName(window.key, window.windowMinutes)).toBe(label);
      expect(window.usedPercent).toBe(0);
      expect(window.resetsAt?.seconds).toBe(1794661200n);
    }

    expect(account({ "x-codex-primary-used-percent": "25" }).windows[0]?.key).toBe("primary_limit");
    expect(account({ "x-codex-primary-used-percent": "NaN" }).windows).toEqual([]);
  });

  test("Claude drops empty watermarks but retains a real zero or rejection", () => {
    const parsed = account({
      "anthropic-ratelimit-unified-5h-utilization": "0",
      "anthropic-ratelimit-unified-7d-utilization": "0.42",
      "anthropic-ratelimit-unified-7d-reset": "1794823200",
    });

    expect(parsed.windows.map((w) => [w.key, w.usedPercent])).toEqual([["seven_day", 42]]);
    expect(
      account({
        "anthropic-ratelimit-unified-5h-utilization": "0",
        "anthropic-ratelimit-unified-5h-status": "allowed",
      }).windows[0]?.usedPercent,
    ).toBe(0);
    expect(account({ "anthropic-ratelimit-unified-5h-status": "rejected" }).windows[0]?.reached).toBe(true);
  });

  test("only normalized plan names leave the auth-file boundary", () => {
    const parsed = proxyAccount({
      provider: "codex",
      id_token: { plan_type: "plus", chatgpt_account_id: "private-account-id", access_token: "private-token" },
    });

    expect(parsed.plan).toBe(ui.ProxyAccountPlan.PLUS);
    const json = JSON.stringify(toJson(ui.ProxyAccountSchema, parsed));
    expect(json).not.toContain("private-account-id");
    expect(json).not.toContain("private-token");
    expect(proxyAccount({ id_token: "raw.jwt.token" }).plan).toBe(ui.ProxyAccountPlan.UNSPECIFIED);
    expect(proxyAccount({ subscription_type: "max", rate_limit_tier: "default_claude_max_20x" }).plan).toBe(
      ui.ProxyAccountPlan.MAX_20X,
    );
    expect(proxyAccount({ tier: "future-plan" }).plan).toBe(ui.ProxyAccountPlan.OTHER);
    expect(proxyAccount({ plan_type: "fixture-secret" }, Date.now(), secretRedactor(["fixture-secret"])).plan).toBe(
      ui.ProxyAccountPlan.OTHER,
    );
    expect(account({ "x-codex-plan-type": "pro" }).plan).toBe(ui.ProxyAccountPlan.PRO_200);
    expect(proxyAccount({ id_token: { plan_type: "pro_100" } }).plan).toBe(ui.ProxyAccountPlan.PRO_100);
    expect(proxyAccount({ chatgpt_plan_type: "Pro 500" }).plan).toBe(ui.ProxyAccountPlan.PRO_500);
    expect(proxyAccount({ subscription_type: "super" }).plan).toBe(ui.ProxyAccountPlan.SUPER);
  });
});

describe("auth-file plans", () => {
  const planObserved = "2026-11-15T10:00:00Z";
  const planNow = Date.parse(planObserved);
  const Plan = ui.ProxyAccountPlan;

  /** Extra fields a proxy can add: a stale claim, or a fork's own (and possibly malformed) multiplier. */
  interface Extra {
    id_token?: { plan_type: string; chatgpt_account_id: string };
    capacity?: string | { value: number; plan?: string | { nested: boolean }; source?: string | number };
  }

  /** Shapes of a real `GET /v0/management/auth-files` listing; every value here is fake. */
  const codex = (index: string, plan: string, used: string, extra: Extra = {}) => ({
    id: `codex-${index}.json`,
    auth_index: index,
    name: `codex-${index}.json`,
    type: "codex",
    provider: "codex",
    email: `person-${index}@example.test`,
    account_type: "oauth",
    account: `person-${index}@example.test`,
    status: "active",
    disabled: false,
    unavailable: false,
    priority: 0,
    weight: 1,
    quota: {
      observed_at: planObserved,
      signals: {
        "X-Codex-Plan-Type": plan,
        "X-Codex-Primary-Used-Percent": used,
        "X-Codex-Primary-Window-Minutes": "10080",
        "X-Codex-Primary-Reset-After-Seconds": "86400",
        "X-Codex-Active-Limit": "codex",
      },
    },
    ...extra,
  });

  const claude = (index: string, used: string, extra: Extra = {}) => ({
    id: `claude-${index}.json`,
    auth_index: index,
    name: `claude-${index}.json`,
    type: "claude",
    provider: "claude",
    email: `person-${index}@example.test`,
    account_type: "oauth",
    status: "active",
    quota: {
      observed_at: planObserved,
      signals: {
        "Anthropic-Ratelimit-Unified-7d-Utilization": used,
        "Anthropic-Ratelimit-Unified-7d-Reset": "1795255200",
        "Anthropic-Ratelimit-Unified-5h-Utilization": "0.1",
        "Anthropic-Ratelimit-Unified-5h-Reset": "1794744000",
        "Anthropic-Ratelimit-Unified-Status": "allowed",
      },
    },
    model_quotas: {
      "claude-opus-fake": {
        observed_at: planObserved,
        signals: { "Anthropic-Ratelimit-Unified-7d-Utilization": used },
      },
    },
    ...extra,
  });

  test("Codex plans come from OpenAI's plan header, fresher than a stored claim", () => {
    const accounts = proxyAccountsOf(
      [
        codex("1", "prolite", "50"),
        codex("2", "promax", "0", { id_token: { plan_type: "pro", chatgpt_account_id: "fake-account-id" } }),
        codex("3", "pro", "10"),
        codex("4", "plus", "100"),
        codex("5", "Pro Lite", "0"),
        codex("6", "future_plan", "0"),
      ],
      planNow,
    );

    expect(accounts.map((a) => a.plan)).toEqual([
      Plan.PRO_100,
      Plan.PRO_500,
      Plan.PRO_200,
      Plan.PLUS,
      Plan.OTHER,
      Plan.OTHER,
    ]);
    expect(JSON.stringify(accounts.map((a) => toJson(ui.ProxyAccountSchema, a)))).not.toContain("fake-account-id");

    // Pro 100 (10 units, half used) + Pro 500 (50 units, unused) = 55 of 60 weekly units.
    const weekly = proxyCapacityGroups(accounts.slice(0, 2), planNow)[0]?.windows[0];
    expect(weekly).toMatchObject({ key: "seven_day", total: 60, remaining: 55, unknown: 0 });
  });

  test("a Claude listing has no plan identifier; its plan stays unknown and counts as 1", () => {
    const accounts = proxyAccountsOf([claude("7", "0.5"), claude("8", "0")], planNow);

    expect(accounts.map((a) => a.plan)).toEqual([Plan.UNSPECIFIED, Plan.UNSPECIFIED]);
    expect(accounts[0]?.windows.map((w) => [w.key, w.usedPercent])).toEqual([
      ["five_hour", 10],
      ["seven_day", 50],
    ]);
    expect(proxyCapacityGroups(accounts, planNow)[0]?.windows.find((w) => w.key === "seven_day")).toMatchObject({
      total: 2,
      remaining: 1.5,
      unknown: 2,
    });
  });

  test("a proxy's own extra fields, valid or malformed, neither change the plan nor drop the account", () => {
    const accounts = proxyAccountsOf(
      [
        claude("9", "0.2", { capacity: { value: 5, plan: "default_claude_max_5x", source: "plan" } }),
        claude("10", "0.2", { capacity: "lots" }),
        claude("11", "0.2", { capacity: { value: -1, plan: { nested: true }, source: 7 } }),
        codex("12", "prolite", "0", { capacity: { value: 999_999, source: "manual" } }),
      ],
      planNow,
    );

    expect(accounts.map((a) => a.plan)).toEqual([Plan.UNSPECIFIED, Plan.UNSPECIFIED, Plan.UNSPECIFIED, Plan.PRO_100]);
    expect(proxyCapacityGroups(accounts, planNow).map((g) => g.windows[0]?.total)).toEqual([3, 10]);
  });

  test("an API-key credential never shows its key as the account label", () => {
    const key = "fake-upstream-key-0123456789";

    const [account] = proxyAccountsOf(
      [{ id: "claude-key", provider: "claude", account_type: "api_key", account: key, label: "Team key" }],
      planNow,
      secretRedactor([]),
    );

    expect(account?.label).toBe("Team key");
    expect(JSON.stringify(toJson(ui.ProxyAccountSchema, account!))).not.toContain(key);
  });
});
