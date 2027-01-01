import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { Provider, ui } from "@canopy/contracts";
import {
  normalizeProviderLimitsSettings,
  setProviderLimitIndicator,
  setProviderLimitVisible,
  validateProviderLimitsSettings,
} from "./provider-limit-display.ts";

const agy5h = "antigravity_quota_aaaaaaaaaaaaaaaaaaaaaaaa";
const agyOther = "antigravity_quota_cccccccccccccccccccccccc";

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
