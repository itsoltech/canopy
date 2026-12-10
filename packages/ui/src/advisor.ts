import { AdvisorSeverity, AdvisorTrigger, type AdvisorConsultation } from "@canopy/contracts";

/**
 * Advisor copy shared by the web and mobile apps (docs/copy.md): the settings an advisor has and how a consultation
 * reads in the transcript. A consultation the main model asked for reads "Asked <model>"; one the advisor started on
 * its own names what it reviewed, so the collapsed row already tells the two apart.
 */
export const advisorCopy = {
  label: "Advisor",
  groupHint: "A second model that your main model can ask for advice in new threads.",
  projectGroupHint: "Use your default advisor or choose one for this project.",
  modelTitle: "Model",
  modelLabel: "Advisor model",
  scopeRowTitle: "Projects",
  hint: "Your main model can ask this model for a second opinion.",
  off: "Off",
  offDetail: "No second opinion",
  inherit: "Use my default",
  review: "Review plans and changes automatically",
  reviewHint: "Each review includes the task and the relevant plan or diff.",
  reviewTitle: "Review plans and changes",
  finalReview: "Review final answers",
  finalReviewHint: "The advisor checks the answer against your request and the agent’s tool results.",
  pick: "Choose an advisor",
  scopeTitle: "Advisor projects",
  scopeHint: "New threads in these projects use this advisor unless the project sets its own.",
  scopeAll: "All projects",
  scopeSelected: "Selected projects",
  scopeChoose: "Choose projects",
  scopeSearch: "Find a project",
  scopeNone: "No project",
  scopeEmpty: "No projects selected.",
  scopeUnavailable: "Unavailable project",
} as const;

export const advisorReviewOptions = [
  {
    key: "automaticReview",
    label: advisorCopy.review,
    title: advisorCopy.reviewTitle,
    hint: advisorCopy.reviewHint,
    reset: "Turn off plan and change reviews",
  },
  {
    key: "reviewFinalAnswer",
    label: advisorCopy.finalReview,
    title: advisorCopy.finalReview,
    hint: advisorCopy.finalReviewHint,
    reset: "Turn off final answer reviews",
  },
] as const;

export type AdvisorConsultationKind = "requested" | "plan" | "diff" | "final";

export function consultationKind(trigger: AdvisorTrigger): AdvisorConsultationKind {
  switch (trigger) {
    case AdvisorTrigger.PLAN_REVIEW:
      return "plan";
    case AdvisorTrigger.DIFF_REVIEW:
      return "diff";
    case AdvisorTrigger.FINAL_REVIEW:
      return "final";
    default:
      return "requested";
  }
}

/** A direct question can have a useful answer even when the advisor has no findings. */
export function advisorReviewOutcome({
  trigger,
  severity,
  advice,
}: Pick<AdvisorConsultation, "trigger" | "severity" | "advice">): string | undefined {
  switch (severity) {
    case AdvisorSeverity.NONE:
      return trigger === AdvisorTrigger.REQUESTED && advice.trim() ? undefined : "No findings";
    case AdvisorSeverity.NIT:
      return "Minor issue";
    case AdvisorSeverity.CONCERN:
      return "Concern";
    case AdvisorSeverity.BLOCKER:
      return "Blocker";
    default:
      return undefined;
  }
}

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

  if (kind === "final")
    return { lead: "Final answer review ·", running: "Reviewing the final answer ·", material: "Reviewed" };

  return { lead: "Asked", running: "Asking", material: "Question" };
}

/** The project scope of the personal advisor, as both clients edit it (ui.AdvisorProjects). */
export interface AdvisorScope {
  readonly projectIds: readonly string[];
  readonly noProject: boolean;
}

/** A project as the checkbox list groups it: the records of one project across linked computers. */
export interface AdvisorScopeProject {
  readonly projectIds: readonly string[];
  readonly workspaces: readonly { readonly projectId: string; readonly homeProjectId?: string }[];
}

/** Every real project ID the grouped project stands for (its records and its workspaces' home projects). */
export function scopeProjectIds(project: AdvisorScopeProject): string[] {
  return [...new Set([...project.projectIds, ...project.workspaces.map((w) => w.homeProjectId || w.projectId)])].filter(
    Boolean,
  );
}

export const scopeIncludes = (scope: AdvisorScope, project: AdvisorScopeProject): boolean =>
  scopeProjectIds(project).some((id) => scope.projectIds.includes(id));

/** The scope with the project checked or unchecked; other IDs (unknown or unavailable projects) stay. */
export function toggleScope(scope: AdvisorScope, project: AdvisorScopeProject, checked: boolean): AdvisorScope {
  const ids = scopeProjectIds(project);
  const rest = scope.projectIds.filter((id) => !ids.includes(id));

  return { projectIds: checked ? [...rest, ...ids] : rest, noProject: scope.noProject };
}

/** IDs no listed project stands for (removed, or on a computer that is not linked now). */
export function unknownScopeIds(scope: AdvisorScope, projects: readonly AdvisorScopeProject[]): string[] {
  const known = new Set(projects.flatMap(scopeProjectIds));

  return scope.projectIds.filter((id) => !known.has(id));
}
