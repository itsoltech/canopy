export const finishPolicyOptions = [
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

export const finishModeLabel = (mode: string) => finishPolicyOptions.find((item) => item.value === mode)?.label ?? mode;
