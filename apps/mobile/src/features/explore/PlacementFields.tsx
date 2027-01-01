import { Text, View } from "react-native";
import { Button, Notice } from "../../ui/components";
import { styles, useColors } from "../../ui/theme";
import { SettingChoice } from "../settings/SettingsGroup";
import { useOpenSettingsSection } from "../settings/navigation";
import type { usePlacement, useAvailability } from "./availability";

interface Props {
  data: ReturnType<typeof useAvailability>;
  place: ReturnType<typeof usePlacement>;
  task: string;
  source?: string;
  tool?: "browser" | "desktop";
}

export function PlacementFields({ data, place, task, source, tool }: Props) {
  const { choices, project, run, workers, missing } = place;
  const c = useColors();
  const settings = useOpenSettingsSection();

  function fix(title: string, text: string, section: string) {
    function open() {
      if (section === "connectors") settings(section, { fromTask: task, topic: "accounts" });
      else settings(section, { fromTask: task });
    }

    return (
      <View style={{ gap: 10 }}>
        <Text style={[styles.body, { color: c.muted }]}>{text}</Text>
        <Button title={title} onPress={open} />
      </View>
    );
  }

  function status() {
    if (!data.checked) return <Text style={[styles.meta, { color: c.muted }]}>Checking computers and agents…</Text>;

    if (!data.computers.length) return fix("Open workers", "Connect a computer to run the agent.", "workers");

    if (!choices.length) return fix("Open projects", "Add the directory you want your agent to use.", "projects");

    if (!project) return <Notice>Choose a project. The previous one is unavailable.</Notice>;

    if (source && data.access.error)
      return <Button title="Retry account check" onPress={() => void data.access.reload()} />;

    if (source && data.access.initialLoading)
      return <Text style={[styles.body, { color: c.muted }]}>Checking tool accounts…</Text>;

    if (missing.length) {
      const label =
        missing.length > 1
          ? "email and Slack User"
          : missing[0] === "mail"
            ? "Google Workspace or Microsoft 365"
            : "Slack User";

      const next = choices.length > 1 ? " Choose another project or review account access." : "";

      return fix("Review tool accounts", `The agent needs access to ${label} here.${next}`, "connectors");
    }

    if (!data.agents.some((a) => a.project === project))
      return fix("Open projects", "Choose a workspace on an online computer.", "projects");

    if (!run && tool && !data.options(true, tool).some((a) => a.project === project))
      return fix(
        "Open agent tools",
        `Use a computer with an available agent and Agent ${tool === "browser" ? "Browser" : "Desktop"}.`,
        "agent-tools",
      );

    if (!run && !workers.length)
      return fix(
        "Open providers",
        "Choose a computer with a signed-in agent that supports these permissions.",
        "providers",
      );

    if (!run) return <Notice>Choose an available computer.</Notice>;

    return null;
  }

  return (
    <View style={{ gap: 10 }}>
      {!!choices.length &&
        (choices.length > 1 || !project ? (
          <SettingChoice title="Project" options={choices} value={project?.id ?? ""} onChange={place.select} />
        ) : source ? (
          <Text style={[styles.label, { color: c.text }]}>{choices[0]?.label}</Text>
        ) : null)}
      {(workers.length > 1 || (workers.length > 0 && !run)) && (
        <SettingChoice
          title="Computer"
          options={workers.map((w) => ({ label: w.name, value: w.id }))}
          value={run?.worker.id ?? ""}
          onChange={place.setWorkerId}
        />
      )}
      {status()}
    </View>
  );
}
