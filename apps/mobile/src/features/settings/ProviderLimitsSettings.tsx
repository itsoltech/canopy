import { useMemo } from "react";
import { Text, View } from "react-native";
import { create } from "@bufbuild/protobuf";
import { ui, type Provider } from "@canopy/contracts";
import {
  applyProviderLimits,
  hasCustomProviderLimits,
  providerLimitCatalog,
  setProviderLimitIndicator,
  setProviderLimitVisible,
  type FilteredUsageSummary,
  type ProviderLimitEntry,
  type ProviderLimitGroup,
} from "@canopy/domain/provider-limit-display";
import { sidebarUsageAccounts } from "@canopy/domain/sidebar-usage";
import { usageSummary } from "@canopy/domain/usage-summary";
import { useAppearance } from "../../state/appearance";
import { useOverview } from "../../state/overview";
import { Badge } from "../../ui/Badge";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/Icon";
import { ProviderIcon } from "../../ui/ProviderIcon";
import { styles, useColors, useTypography, weightedFont } from "../../ui/theme";
import { usageColor } from "../navigation/usage-color";
import { AccountConfigNotices } from "./AccountConfigNotices";
import { SettingChoice, SettingsActions, SettingsGroup, SettingToggle } from "./SettingsGroup";
import { useSettingsResource } from "./resource";

const whole = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });

function indicatorValue(group: ProviderLimitGroup): string {
  if (group.indicatorMode === ui.ProviderLimitIndicatorMode.LIMIT && group.indicatorLimitKey)
    return `limit:${group.indicatorLimitKey}`;

  if (group.indicatorMode === ui.ProviderLimitIndicatorMode.LOWEST) return "mode:lowest";

  if (group.indicatorMode === ui.ProviderLimitIndicatorMode.HIDDEN) return "mode:hidden";

  return "mode:auto";
}

function indicatorSummary(group: ProviderLimitGroup): string {
  if (group.indicatorMode === ui.ProviderLimitIndicatorMode.LIMIT)
    return group.limits.find((entry) => entry.key === group.indicatorLimitKey)?.name ?? "Specific limit";

  if (group.indicatorMode === ui.ProviderLimitIndicatorMode.LOWEST || !group.supportsDefaultVsLowest)
    return "Lowest visible";

  return "Default";
}

function entryDescription(entry: ProviderLimitEntry): string {
  if (entry.reported && entry.percentLeft !== undefined)
    return [`${whole.format(entry.percentLeft)}% left`, entry.resetText].filter(Boolean).join(" · ");

  return entry.placeholder ? "No current reading" : "Not reported right now";
}

function countDescription(group: ProviderLimitGroup): string | undefined {
  if (!group.totalCount) return group.extra ? "Extra usage active" : undefined;

  if (group.visibleCount === 0) return "Hidden from Provider limits";

  if (group.visibleCount === group.totalCount) return `All ${group.totalCount} in Provider limits`;

  return `${group.visibleCount} of ${group.totalCount} in Provider limits`;
}

function IndicatorPreview({
  filtered,
  hasRaw,
  groupByProvider,
  customized,
  saving,
  onRestore,
}: {
  filtered: FilteredUsageSummary;
  hasRaw: boolean;
  groupByProvider: ReadonlyMap<Provider, ProviderLimitGroup>;
  customized: boolean;
  saving: boolean;
  onRestore: () => void;
}) {
  const c = useColors("settings");
  const type = useTypography();

  return (
    <SettingsGroup
      title="Sidebar indicator"
      description="Choose which limits appear in Provider limits and drive each sidebar bar."
      actions={
        <SettingsActions>
          <Button
            title="Restore defaults"
            icon="arrow-path"
            size="sm"
            disabled={!customized || saving}
            onPress={onRestore}
          />
        </SettingsActions>
      }
    >
      <View style={[styles.row, { gap: 16, alignItems: "center" }]}>
        <View
          style={{
            width: 56,
            height: 36,
            borderRadius: 8,
            backgroundColor: c.inset,
            alignItems: "center",
            justifyContent: "center",
            gap: 4,
            flexShrink: 0,
          }}
        >
          {filtered.glance.length ? (
            filtered.glance.map((item) => (
              <View
                key={item.provider}
                style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: c.ring, overflow: "hidden" }}
              >
                <View
                  style={{
                    width: `${item.tone === "extra" ? 100 : (item.percentLeft ?? 0)}%`,
                    minWidth: 2,
                    height: 4,
                    borderRadius: 2,
                    backgroundColor: usageColor(item.tone, c),
                  }}
                />
              </View>
            ))
          ) : (
            <Icon name="bars-3" color={c.muted} />
          )}
        </View>
        <View style={{ minWidth: 0, flex: 1, gap: 4 }}>
          {filtered.glance.length ? (
            filtered.glance.map((item) => {
              const group = groupByProvider.get(item.provider);

              return (
                <View key={item.provider} style={[styles.row, { flexWrap: "wrap", gap: 6 }]}>
                  <Text style={[type.meta, weightedFont(type.meta.fontFamily, "medium"), { color: c.text }]}>
                    {item.name}
                  </Text>
                  {group ? <Text style={[type.meta, { color: c.muted }]}>{indicatorSummary(group)}</Text> : null}
                  <Text style={[type.meta, { color: item.tone === "neutral" ? c.soft : usageColor(item.tone, c) }]}>
                    {item.tone === "extra"
                      ? "Extra usage"
                      : item.percentLeft !== undefined
                        ? `${whole.format(item.percentLeft)}% left`
                        : "Reported"}
                  </Text>
                </View>
              );
            })
          ) : (
            <Text style={[type.meta, { color: c.muted }]}>
              {hasRaw
                ? filtered.rows.length
                  ? "No sidebar bars shown. The sheet stays reachable from the sidebar footer."
                  : "All reported limits are hidden from the sidebar bar and sheet."
                : "No live readings right now. Saved rules stay ready below."}
            </Text>
          )}
        </View>
      </View>
    </SettingsGroup>
  );
}

function ProviderLimitGroupCard({
  group,
  saving,
  onIndicator,
  onToggle,
}: {
  group: ProviderLimitGroup;
  saving: boolean;
  onIndicator: (value: string) => void;
  onToggle: (entry: ProviderLimitEntry, visible: boolean) => void;
}) {
  const c = useColors("settings");
  const type = useTypography();

  return (
    <SettingsGroup title={group.name} description={countDescription(group)}>
      <SettingChoice
        title="Sidebar bar"
        value={indicatorValue(group)}
        disabled={saving}
        onChange={onIndicator}
        options={[
          ...(group.supportsDefaultVsLowest
            ? [
                {
                  value: "mode:auto",
                  label: "Default",
                  description: "Longest visible window, warning from lowest visible",
                },
                {
                  value: "mode:lowest",
                  label: "Lowest visible",
                  description: "Fill and warning follow the lowest visible limit",
                },
              ]
            : [
                {
                  value: "mode:auto",
                  label: "Lowest visible",
                  description: "Fill and warning follow the lowest visible pool",
                },
              ]),
          { value: "mode:hidden", label: "Hidden", description: "Omit from the sidebar bar" },
          ...group.limits.map((entry) => ({
            value: `limit:${entry.key}`,
            label: entry.name,
            description: entryDescription(entry),
          })),
        ]}
      />
      {group.limits.map((entry) => (
        <SettingToggle
          key={entry.key}
          title={entry.name}
          description={entryDescription(entry)}
          value={entry.visible}
          disabled={saving}
          accessory={entry.isIndicatorTarget ? <Badge>Sidebar bar</Badge> : undefined}
          onChange={(visible) => onToggle(entry, visible)}
        />
      ))}
      {!group.limits.length && group.extra ? (
        <View style={[styles.row, { gap: 8 }]}>
          <ProviderIcon provider={group.provider} />
          <Text style={[type.meta, { color: c.muted, flex: 1 }]}>
            Extra usage is active with no individual limit windows reported.
          </Text>
        </View>
      ) : null}
    </SettingsGroup>
  );
}

export function ProviderLimitsSettings({ now }: { now: number }) {
  const c = useColors("settings");
  const type = useTypography();
  const overview = useOverview();
  const { user, saving, update } = useAppearance();
  const proxies = useSettingsResource("ListProxies", (api) => api.listProxies({}));
  const accounts = useMemo(() => sidebarUsageAccounts(overview.workers, now), [overview.workers, now]);

  const rawRows = useMemo(
    () => usageSummary(accounts, proxies.data?.proxies ?? [], now),
    [accounts, proxies.data, now],
  );

  const settings = user?.providerLimits;
  const filtered = useMemo(() => applyProviderLimits(rawRows, settings, now), [rawRows, settings, now]);
  const catalog = useMemo(() => providerLimitCatalog(rawRows, settings, now), [rawRows, settings, now]);
  const customized = hasCustomProviderLimits(settings);
  const groupByProvider = useMemo(() => new Map(catalog.map((group) => [group.provider, group] as const)), [catalog]);

  function save(next: ui.ProviderLimitsSettings) {
    void update({ providerLimits: next });
  }

  function changeIndicator(provider: Provider, group: ProviderLimitGroup, value: string) {
    if (value === "mode:auto") save(setProviderLimitIndicator(settings, provider, ui.ProviderLimitIndicatorMode.AUTO));
    else if (value === "mode:lowest")
      save(setProviderLimitIndicator(settings, provider, ui.ProviderLimitIndicatorMode.LOWEST));
    else if (value === "mode:hidden")
      save(setProviderLimitIndicator(settings, provider, ui.ProviderLimitIndicatorMode.HIDDEN));
    else if (value.startsWith("limit:")) {
      const key = value.slice(6);
      const entry = group.limits.find((item) => item.key === key);
      save(setProviderLimitIndicator(settings, provider, ui.ProviderLimitIndicatorMode.LIMIT, key, entry?.name));
    }
  }

  return (
    <View style={{ gap: 20 }}>
      <AccountConfigNotices sections={["providerLimits"]} />
      {catalog.length ? (
        <>
          <IndicatorPreview
            filtered={filtered}
            hasRaw={rawRows.length > 0}
            groupByProvider={groupByProvider}
            customized={customized}
            saving={saving}
            onRestore={() => save(create(ui.ProviderLimitsSettingsSchema))}
          />
          {catalog.map((group) => (
            <ProviderLimitGroupCard
              key={group.provider}
              group={group}
              saving={saving}
              onIndicator={(value) => changeIndicator(group.provider, group, value)}
              onToggle={(entry, visible) =>
                save(setProviderLimitVisible(settings, group.provider, entry.key, visible, entry.name))
              }
            />
          ))}
        </>
      ) : (
        <SettingsGroup title="No limits reported yet">
          <Text style={[type.meta, { color: c.muted }]}>
            Limits appear here once a connected worker or proxy reports account usage.
          </Text>
        </SettingsGroup>
      )}
    </View>
  );
}
