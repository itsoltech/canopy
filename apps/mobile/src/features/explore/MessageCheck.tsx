import { useState } from "react";
import { Text, View } from "react-native";
import { create } from "@bufbuild/protobuf";
import { PermissionMode, ui } from "@canopy/contracts";
import {
  checkGoal,
  checkPrompt,
  connectionSummary,
  messageSources,
  missingAccounts,
  requestedSource,
  requestedTiming,
  singleChannel,
} from "@canopy/client-state/discovery/message-check";
import { timingLabel } from "@canopy/client-state/discovery/message-timing";
import { useSession } from "../../state/session";
import { useAppearance } from "../../state/appearance";
import { Button, Segmented } from "../../ui/components";
import { styles, useColors } from "../../ui/theme";
import { SettingChoice } from "../settings/SettingsGroup";
import { useOpenSettingsSection } from "../settings/navigation";
import { useDiscovery } from "./actions";
import { useAvailability, usePlacement, projectLabel } from "./availability";
import { PlacementFields } from "./PlacementFields";

export function MessageCheck({ query, projectId }: { query: string; projectId?: string }) {
  const c = useColors();
  const openSettings = useOpenSettingsSection();
  const { threadsEnabled } = useAppearance();
  const [source, setSource] = useState(() => requestedSource(query));
  const data = useAvailability();
  const goal = checkGoal(query);
  const channel = singleChannel(query);

  const example =
    goal === "reply"
      ? "Lee asked whether the new cover is ready. Reply by Friday."
      : goal === "summary"
        ? `${channel ?? "The team"} has one update. The launch moved to Thursday.`
        : "Lee needs a decision on the print order today.";

  return (
    <>
      <Text selectable style={[styles.heading, { color: c.text }]}>
        {query}
      </Text>
      <View style={{ gap: 6 }}>
        <Text style={[styles.label, { color: c.text }]}>Sample result</Text>
        <Text style={[styles.body, { color: c.muted }]}>{example}</Text>
      </View>
      {threadsEnabled ? (
        <>
          <Text style={[styles.label, { color: c.text }]}>Which messages should the agent check?</Text>
          <Segmented wrap options={messageSources} value={source} onChange={setSource} />
          {source ? (
            <CheckPlacement key={source} data={data} projectId={projectId} query={query} source={source} />
          ) : (
            <Text style={[styles.body, { color: c.muted }]}>{connectionSummary(data.access.data?.accounts ?? [])}</Text>
          )}
        </>
      ) : (
        <Button title="Turn on Threads in General" onPress={() => openSettings("general")} />
      )}
    </>
  );
}

type Access = ReturnType<typeof useAvailability>;

function CheckPlacement({
  data,
  projectId,
  query,
  source,
}: {
  data: Access;
  projectId?: string;
  query: string;
  source: string;
}) {
  const c = useColors();
  const { client } = useSession();
  const { schedule } = useDiscovery();
  const place = usePlacement(data, source, projectId);
  const [selected, pick] = useState("");
  const timing = requestedTiming(query);
  const details = messageSources.find((item) => item.value === source);
  const goal = checkGoal(query);
  const candidates = place.runs.filter((run) => run.worker.id === place.run?.worker.id);

  const options = candidates.map(({ model, workspace }) => ({
    label: model.name,
    description: [model.profileId, workspace.rootPath].filter(Boolean).join(" · "),
    value: JSON.stringify([workspace.id, model.key]),
  }));

  const index = options.findIndex((option) => option.value === selected);
  const run = candidates[Math.max(index, 0)];
  const allowed = !!run && !!data.access.data && !place.missing.length && !data.access.error;
  const prompt = details ? checkPrompt(details.where, query) : "";
  const project = place.project;

  function review() {
    if (!project || !client || !run || !allowed || !details) return;
    const { workspace, model } = run;
    schedule({
      newThread: create(ui.NewThreadScheduleSchema, {
        projectId: project.id,
        placement: "specific",
        workspaceId: workspace.id,
        provider: model.provider,
        model: model.model,
        providerProfileId: model.profileId,
        permissionMode: PermissionMode.ASK,
      }),
      projectId: project.id,
      prompt,
      timing,
      runs: 5,
      name: goal === "summary" ? details.summary : goal === "reply" ? "Messages awaiting a reply" : details.name,
      check: async () => {
        const { accounts } = await client.api.listConnectors({}, { timeoutMs: 10000 });

        if (missingAccounts(source, project, accounts).length)
          return "Account access changed. Cancel and review the project and accounts.";

        return undefined;
      },
    });
  }

  return (
    <>
      <PlacementFields data={data} place={place} source={source} task="message-check" />
      {allowed && run && project && (
        <>
          {options.length > 1 && (
            <SettingChoice
              title="Model"
              options={options}
              value={options[Math.max(index, 0)]?.value ?? ""}
              onChange={pick}
            />
          )}
          <View style={{ gap: 8 }}>
            <Text style={[styles.label, { color: c.text }]}>{timingLabel(timing)} for 5 runs</Text>
            <Text style={[styles.body, { color: c.muted }]}>
              {Intl.DateTimeFormat().resolvedOptions().timeZone}. Each run opens a new thread in {projectLabel(project)}{" "}
              on “{run.worker.name}” with {run.model.name} and Ask first permissions.
            </Text>
            <Text style={[styles.body, { color: c.muted }]}>
              Review the message and time before saving. Pause it later in Scheduled tasks.
            </Text>
          </View>
          <Button variant="primary" title="Review schedule" onPress={review} />
        </>
      )}
    </>
  );
}
