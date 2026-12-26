import type { ResearchAgent, ResearchConfig, ResearchPoolPlan } from "@canopy/domain/autoresearch";
import { StyleSheet, Text, View } from "react-native";
import { useOverview } from "../../state/overview";
import { useColors, useTypography, weightedFont } from "../../ui/theme";
import { effortLabel, profileValue, providerName } from "../models/catalog";
import { usd } from "../worker-pools/pools";

const roles = { researcher: "Researcher", reviewer: "Reviewer", implementer: "Implementer" };

function manualRoles(config: ResearchConfig): ResearchAgent[] {
  const researcher: ResearchAgent = {
    role: "researcher",
    provider: config.provider,
    model: config.model,
    effort: config.effort ?? "",
    profileId: config.profileId,
    reason: "",
  };

  if (!config.directed) return [researcher];

  return [
    researcher,
    {
      ...researcher,
      role: "implementer",
      model: config.implementerModel || researcher.model,
      effort: config.implementerEffort || researcher.effort,
    },
  ];
}

export function AgentRoles({ config }: { config: ResearchConfig }) {
  const { projects, workers } = useOverview();
  const c = useColors();
  const type = useTypography();
  const project = projects.find((item) => item.id === config.projectId && !item.nodeId);
  const workspace = project?.workspaces.find((item) => item.id === config.workspaceId);
  const worker = workers.find((item) => item.id === workspace?.workerId && !item.nodeId);
  const agents = config.assignments ?? manualRoles(config);

  return (
    <View style={layout.group}>
      {agents.map((agent) => {
        const { role, provider, profileId, model, effort, reason } = agent;
        const profile = profileValue(profileId);

        const account = worker?.providerInstances.find(
          (item) => item.harness === provider && profileValue(item.id) === profile,
        );

        const label = account?.label || profile || "Device login";

        return (
          <View key={role} style={layout.block}>
            <Text
              accessibilityRole="header"
              style={[type.small, weightedFont(type.small.fontFamily, "semibold"), { color: c.text }]}
            >
              {roles[role]}
            </Text>
            <Text selectable style={[type.body, { color: c.text }]}>
              {model}
            </Text>
            <Text selectable style={[type.small, { color: c.soft }]}>
              {[providerName(provider), label, effort && effortLabel(effort) + " effort"].filter(Boolean).join(" · ")}
            </Text>
            {!!reason && <Text style={[type.small, { color: c.muted }]}>{reason}</Text>}
          </View>
        );
      })}
    </View>
  );
}

export function PoolDetails({ pool }: { pool: ResearchPoolPlan }) {
  const c = useColors();
  const type = useTypography();

  return (
    <View style={layout.block}>
      <Text selectable style={[type.body, weightedFont(type.body.fontFamily, "medium"), { color: c.text }]}>
        {pool.name || "Worker pool"} · {pool.count.toLocaleString()} {pool.count === 1 ? "worker" : "workers"}
      </Text>
      <Text style={[type.small, layout.numbers, { color: c.soft }]}>
        {pool.estimatedUsd ? `Full runtime estimate · ${usd(pool.estimatedUsd)}` : "No hourly estimate"}
        {"\n"}Pool spending limit · {usd(pool.maxCostUsd)}
      </Text>
    </View>
  );
}

const layout = StyleSheet.create({
  block: { gap: 4 },
  group: { gap: 12 },
  numbers: { fontVariant: ["tabular-nums"] },
});
