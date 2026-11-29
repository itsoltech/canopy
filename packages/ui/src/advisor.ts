/**
 * Advisor copy shared by the web and mobile apps (docs/copy.md): the settings an advisor has and how a consultation
 * reads in the transcript. A consultation the main model asked for reads "Asked <model>"; one the advisor started on
 * its own names what it reviewed, so the collapsed row already tells the two apart.
 */
export const advisorCopy = {
  label: "Advisor",
  hint: "Your main model can ask this model for a second opinion.",
  off: "Off",
  offDetail: "No second opinion",
  inherit: "Use my default",
  review: "Review plans and changes automatically",
  reviewHint: "Each review includes the task and the relevant plan or diff.",
  reviewTitle: "Automatic review",
  pick: "Choose an advisor",
} as const;

export type AdvisorConsultationKind = "requested" | "plan" | "diff";

export interface AdvisorConsultationCopy {
  /** Before the model's name in the row: "Asked", "Automatic plan review ·". */
  readonly lead: string;
  /** While it runs. */
  readonly running: string;
  /** Heading of what the advisor got. */
  readonly material: string;
}

export function advisorConsultationCopy(kind: AdvisorConsultationKind): AdvisorConsultationCopy {
  if (kind === "plan")
    return { lead: "Automatic plan review ·", running: "Reviewing the plan ·", material: "Reviewed" };

  if (kind === "diff")
    return { lead: "Automatic diff review ·", running: "Reviewing the changes ·", material: "Reviewed" };

  return { lead: "Asked", running: "Asking", material: "Question" };
}
