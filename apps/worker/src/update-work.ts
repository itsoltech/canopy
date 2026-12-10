export interface WorkerUpdateWork {
  admissions: number;
  turns: number;
  generations: number;
  backgroundTasks: number;
}

export type WorkerForegroundWork = Omit<WorkerUpdateWork, "backgroundTasks">;

export function hasUpdateWork({ admissions, turns, generations, backgroundTasks }: WorkerUpdateWork): boolean {
  return admissions + turns + generations + backgroundTasks > 0;
}

export function hasForegroundUpdateWork({ admissions, turns, generations }: WorkerForegroundWork): boolean {
  return admissions + turns + generations > 0;
}

const list = new Intl.ListFormat("en", { type: "conjunction" });

/** Counts are safe to report through the frozen UpdateService reason field. */
export function updateWaitingReason({ admissions, turns, generations, backgroundTasks }: WorkerUpdateWork): string {
  const pending = [
    admissions && `${admissions} operation${admissions === 1 ? "" : "s"} in progress`,
    turns && `${turns} active turn${turns === 1 ? "" : "s"}`,
    generations && `${generations} text generation${generations === 1 ? "" : "s"}`,
  ].filter((entry) => entry !== 0);

  const next = backgroundTasks
    ? ` The worker stops ${backgroundTasks} background task${backgroundTasks === 1 ? "" : "s"} before restarting.`
    : "";

  return `Waiting for ${list.format(pending)} to finish.${next}`;
}
