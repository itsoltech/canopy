const DAY = 86_400_000;

export interface RunEstimate {
  matched: number;
  runs: number;
  /** The most runs in any 24 hours of the sample. */
  busiestDay: number;
}

/** Each match could start one run if the bot were idle. Count matches in rolling 24-hour windows. */
export function estimateRuns(times: readonly number[]): RunEstimate {
  const sorted = [...times].sort((a, b) => a - b);
  let dayStart = 0;
  let busiestDay = 0;

  for (const [i, at] of sorted.entries()) {
    while (sorted[dayStart]! <= at - DAY) dayStart += 1;
    busiestDay = Math.max(busiestDay, i - dayStart + 1);
  }

  return { matched: times.length, runs: times.length, busiestDay };
}
