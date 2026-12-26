import type { FlowGraph, Step } from "@canopy/domain/automations";
import { workflowIssue } from "./workflow-graph";
import { names } from "@canopy/domain/automation-editor";
import { useGuide } from "../explore/actions";
import { DiscoveryHint } from "../explore/DiscoveryHint";

interface Props {
  flow: FlowGraph;
  name: string;
  enabled: boolean;
  preview?: boolean;
}

export function WorkflowHint({ flow, name, enabled, preview }: Props) {
  const { active } = useGuide();

  if (!active) return null;
  const issue = workflowIssue(flow);
  const target = issue?.id && flow.nodes.find((node) => node.id === issue.id);

  if (issue)
    return (
      <DiscoveryHint stage={2} text={target ? `Open “${names[target.step.kind]}”. ${issue.message}` : issue.message} />
    );

  if (!name.trim()) return <DiscoveryHint stage={2} text="Enter a workflow name in Steps." />;

  if (!preview) return <DiscoveryHint stage={2} text="Open Preview to check the path without running any actions." />;

  return (
    <DiscoveryHint
      stage={3}
      text={
        enabled
          ? "Check the path and messages. Save enables this workflow."
          : "Check the path and messages. Save keeps this workflow paused."
      }
    />
  );
}

function stepHelp(step: Step) {
  if ("event" in step) return "Choose the project and event that start this workflow.";

  switch (step.kind) {
    case "cron":
      return "Check the time zone and next runs before choosing Done.";
    case "manual":
      return "Choose a schedule or event to start runs automatically.";
    case "condition":
      return "Check the condition and where each branch leads.";
    case "create":
      return "Choose a project, workspace and agent. Review the message for each new thread.";
    case "message":
      return "Check which thread receives the message and edit the text if needed.";
    case "rename":
      return "Check the thread and its new title.";
    case "archive":
      return "Check which thread and side threads this action archives.";
    case "restore":
      return "Choose the archived thread to restore.";
  }
}

export function StepHint({ step }: { step: Step }) {
  return <DiscoveryHint stage={2} text={stepHelp(step)} />;
}
