import { router } from "expo-router";
import { useRef, useState } from "react";
import { useAppearance } from "../../state/appearance";
import { IconButton } from "../../ui/components";
import { PickerSheet, type PickerSection } from "../../ui/Picker";
import { usePickerAnchor } from "../../ui/PickerPopover";
import { DecisionsSheet } from "../decisions/DecisionsSheet";
import { ProjectSearchSheet } from "../threads/ProjectSearchSheet";
import { useDiscovery } from "../explore/actions";
import { IssuesSheet, PullRequestsSheet } from "../trackers/TrackerSheets";

type Tool =
  | "autoresearch"
  | "automations"
  | "today"
  | "decisions"
  | "messages"
  | "issues"
  | "pulls"
  | "explore"
  | "ask"
  | "setup";

export function SidebarTools({ query }: { query: string }) {
  const { modules } = useAppearance();
  const actions = useDiscovery();
  const threads = modules.includes("threads");
  const anchor = usePickerAnchor();
  const pending = useRef<Tool | undefined>(undefined);
  const [visible, setVisible] = useState(false);
  const [tool, setTool] = useState<Tool>();
  const close = () => setTool(undefined);

  const sections: PickerSection<Tool>[] = [
    {
      options: [
        { value: "explore", label: "Explore Canopy", icon: "light-bulb" },
        { value: "ask", label: "Ask about Canopy", icon: "question-mark-circle" },
        { value: "setup", label: "Set up Canopy", icon: "cog-6-tooth" },
      ],
    },
    { options: [{ value: "decisions", label: "Open decisions", icon: "hand-raised" }] },
  ];

  if (threads) {
    sections.push({
      options: [
        { value: "autoresearch", label: "Open Autoresearch", icon: "flask" },
        { value: "automations", label: "Open automations", icon: "bolt" },
        { value: "today", label: "Open today’s plan", icon: "calendar-days" },
        { value: "messages", label: "Search project messages", icon: "magnifying-glass", wrapLabel: true },
      ],
    });
  }

  sections.push({
    options: [
      { value: "issues", label: "Browse issues", icon: "clipboard-document" },
      { value: "pulls", label: "Browse pull requests", icon: "code-bracket" },
    ],
  });

  return (
    <>
      <IconButton ref={anchor} icon="ellipsis-horizontal" label="Open tools" onPress={() => setVisible(true)} />
      <PickerSheet<Tool>
        title="Tools"
        anchor={anchor}
        visible={visible}
        sections={sections}
        onSelect={(value) => {
          pending.current = value;
        }}
        onClose={() => setVisible(false)}
        onDismiss={() => {
          if (pending.current === "automations") router.navigate("/automations");
          else if (pending.current === "autoresearch") router.push("/autoresearch");
          else if (pending.current === "today") actions.today();
          else if (pending.current === "explore") actions.explore();
          else if (pending.current === "ask") actions.ask(query);
          else if (pending.current === "setup") router.push("/setup");
          else setTool(pending.current);
          pending.current = undefined;
        }}
      />
      {tool === "decisions" && <DecisionsSheet onClose={close} />}
      {threads && tool === "messages" && <ProjectSearchSheet initialQuery={query} onClose={close} />}
      {tool === "issues" && <IssuesSheet onClose={close} />}
      {tool === "pulls" && <PullRequestsSheet onClose={close} />}
    </>
  );
}
