const modes = [
  { value: "off", label: "Off", description: "Skip finish checks." },
  { value: "shadow", label: "Measure only", description: "Evaluate replies privately to measure accuracy." },
  {
    value: "findings",
    label: "Show findings",
    description: "Show evidence of missing work beside the original reply.",
  },
  {
    value: "correct",
    label: "Correct the reply",
    description: "Allow one correction based on the available evidence.",
  },
  {
    value: "continue",
    label: "Finish the task",
    description: "Allow one authorized step to complete a missing result.",
  },
];

export const finishModeLabel = (mode: string) => modes.find((item) => item.value === mode)?.label ?? mode;

export function finishPolicyOptions(kind: "room" | "project" | "bot", ceiling: string) {
  return kind === "room"
    ? [
        { value: "inherit", label: "Use project setting", description: finishModeLabel(ceiling) },
        ...modes.slice(0, modes.findIndex((m) => m.value === ceiling) + 1),
      ]
    : modes;
}
