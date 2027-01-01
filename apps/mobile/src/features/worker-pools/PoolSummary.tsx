import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import type { ui } from "@canopy/contracts";
import { automaticCloud, automationOn, cloudImageLabel, infrastructureFor } from "@canopy/domain/pool-editor";
import { Accordion } from "../../ui/Accordion";
import { Badge } from "../../ui/Badge";
import { Icon } from "../../ui/Icon";
import { useColors, useTypography, weightedFont } from "../../ui/theme";
import { SettingsRow } from "../settings/SettingsGroup";
import { AutomationReview } from "./editor/AutomationFields";
import { ProjectScope } from "./editor/PoolProjects";
import {
  automaticBoat,
  boatSetupCost,
  dockerHostSummary,
  finished,
  infrastructureName,
  poolSummary,
  usd,
} from "./pools";

interface Props {
  pool: ui.WorkerPool;
  snapshot: ui.WorkerPoolsSnapshot;
  menu: ReactNode;
}

function monthlyEstimate({ hourlyUsd, spentUsd, policy }: ui.WorkerPool) {
  const budget = policy?.monthlyUsd;

  if (!hourlyUsd && !spentUsd)
    return budget ? `No cost estimate · ${usd(budget)} monthly budget inactive` : "No cost estimate · No monthly limit";

  const spent = usd(spentUsd);
  const total = budget ? `About ${spent} of ${usd(budget)} this month` : `About ${spent} this month · No monthly limit`;

  return hourlyUsd ? total : `${total}\nNo estimate for new runs`;
}

function capacity(pool: ui.WorkerPool, leases: ui.WorkerPoolLease[]) {
  // Match gateway capacity, including tests and standby workers across all projects.
  const active = leases.filter((lease) => lease.poolId === pool.id && !finished(lease));
  const queued = active.filter((lease) => lease.state === "queued").length;
  const used = active.filter((lease) => lease.state !== "queued" && lease.state !== "stopped").length;
  const standby = active.filter((lease) => lease.state === "warm").length;

  const limit = pool.policy?.maxRunning;
  const slots = limit ? `${used.toLocaleString()} of ${limit.toLocaleString()}` : used.toLocaleString();
  const unit = (limit ?? used) === 1 ? "slot" : "slots";

  return [
    `${slots} ${unit} in use`,
    `${standby.toLocaleString()} on standby`,
    queued && `${queued.toLocaleString()} queued`,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function PoolSummary({ pool, snapshot, menu }: Props) {
  const c = useColors("settings");
  const type = useTypography();
  const [expanded, setExpanded] = useState(false);
  const enabled = pool.policy?.enabled;
  const status = enabled ? "Enabled" : "Disabled";
  const automatic = pool.allowAutomation && automationOn(pool.policy?.automation);
  const host = dockerHostSummary(pool, snapshot.dockerWorkers) || infrastructureName(pool);
  const meta = [type.meta, { color: c.muted }];

  return (
    <View style={{ gap: 2 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${pool.name}, ${status}`}
          accessibilityHint={expanded ? "Hide pool details" : "Show pool details"}
          accessibilityState={{ expanded }}
          onPress={() => setExpanded(!expanded)}
          style={({ pressed }) => ({
            flex: 1,
            minWidth: 0,
            minHeight: 48,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            backgroundColor: pressed ? c.pressed : "transparent",
          })}
        >
          <Icon name={expanded ? "chevron-down" : "chevron-right"} color={c.icon} />
          <Text
            numberOfLines={expanded ? undefined : 2}
            style={[type.chrome, weightedFont(type.chrome.fontFamily, "medium"), { color: c.text, flex: 1 }]}
          >
            {pool.name}
          </Text>
          <Badge tone={enabled ? "emerald" : "neutral"}>{status}</Badge>
        </Pressable>
        {menu}
      </View>
      <Text style={meta}>{host}</Text>
      <Text style={[type.meta, { color: c.text }]}>{capacity(pool, snapshot.leases)}</Text>
      <Text style={meta}>{monthlyEstimate(pool)}</Text>
      <Text style={meta}>{automatic ? "Automation on" : "Automation off"}</Text>
      <Accordion open={expanded}>
        <PoolDetails pool={pool} snapshot={snapshot} />
      </Accordion>
    </View>
  );
}

function PoolDetails({ pool, snapshot }: Pick<Props, "pool" | "snapshot">) {
  const { policy } = pool;
  const imageLabel = infrastructureFor(pool.infrastructure || pool.driver)?.image.label ?? "Image";
  const idle = policy?.lifecycle === "ephemeral" ? "Tries to return work" : "Stops";

  const limits = [
    `${pool.ttlMinutes.toLocaleString()} min runtime limit`,
    policy && `${idle} after ${policy.idleMinutes.toLocaleString()} min idle`,
    policy && `Standby target · ${policy.minReady.toLocaleString()}`,
    policy &&
      `Keep stopped workers for ${policy.retentionDays.toLocaleString()} ${policy.retentionDays === 1 ? "day" : "days"}`,
  ];

  return (
    <View style={{ paddingVertical: 8, gap: 10 }}>
      <SettingsRow title="Worker" description={poolSummary(pool)} />
      {automaticBoat(pool) ? (
        <SettingsRow
          title="Private Boat machine"
          description={`Canopy forks workers from a stopped machine and rebuilds it when it expires. ${boatSetupCost}`}
        />
      ) : automaticCloud(pool) ? (
        <SettingsRow title="Automatic setup" description={cloudImageLabel + " · SSH tunnel · Paid public IPv4"} />
      ) : (
        <SettingsRow title={imageLabel} description={pool.image} />
      )}
      <SettingsRow title="Limits" description={limits.filter(Boolean).join("\n")} />
      <ProjectScope pool={pool} />
      {pool.runSetup && (
        <SettingsRow
          title="Project setup"
          description="The worker runs the image’s setup script on each project copy."
        />
      )}
      {pool.allowAutomation && <AutomationReview pool={pool} bots={snapshot.automationBots} />}
    </View>
  );
}
