import { create } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { github } from "@canopy/contracts";
import { checkLook } from "@canopy/domain/github-pr";
import { safeHref } from "@canopy/domain/markdown";
import { Code, ConnectError } from "@connectrpc/connect";

type Job = github.PullRequestJob;

type Request = github.PullRequestPageRequest;

export const attemptsUnavailable = "Canopy shows attempts for GitHub Actions jobs only.";

interface AttemptApi {
  list: (request: Request) => Promise<github.PullRequestJobsPage>;
  error: (request: Request) => Promise<github.PullRequestJobLogPage>;
}

export interface Evidence {
  loading?: boolean;
  retry?: boolean;
  label: string;
  text?: string;
}

interface State {
  jobs: readonly Job[];
  name: string;
  pair: readonly string[];
  cursor: string;
  partial: boolean;
  latest: number;
  busy: boolean;
  problem: string;
  evidence: ReadonlyMap<string, Evidence>;
}

const changed = "The checks changed. Refresh the pull request.";
const denied = "GitHub denied access. Check this account’s repository permissions.";

function failure(cause: unknown) {
  switch (ConnectError.from(cause).code) {
    case Code.PermissionDenied:
      return denied;
    case Code.ResourceExhausted:
      return "GitHub is limiting requests. Try again later.";
    case Code.NotFound:
    case Code.FailedPrecondition:
      return changed;
    default:
      return "Could not load the job details. Check your connection and retry.";
  }
}

function evidence(page: github.PullRequestJobLogPage): Evidence {
  if (page.firstError) {
    const source = page.errorSource === "annotation" ? "annotations" : "the log";

    return { label: `First error from ${source}${page.truncated ? " (truncated)" : ""}`, text: page.firstError };
  }

  switch (page.errorSource) {
    case "expired":
      return { label: "The log expired. Check the job summary." };
    case "denied":
      return { label: denied };
    case "none":
      return {
        label: page.truncated
          ? "No error found in the available excerpt. Check the full run."
          : "No error found. Check the full run.",
      };
    default:
      return { label: "GitHub didn’t return a log. Check the job summary." };
  }
}

function duration(job: Job) {
  if (!job.startedAt || !job.completedAt) return "";
  const seconds = Number(job.completedAt.seconds - job.startedAt.seconds);

  if (seconds < 0) return "";

  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

export function attemptInfo(job: Job) {
  const started = job.startedAt ? timestampDate(job.startedAt) : undefined;

  return {
    look: checkLook(job.state),
    duration: duration(job),
    started: started?.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" }),
    url: safeHref(job.attemptUrl),
    jobUrl: safeHref(job.url),
    failed: ["failure", "error", "timed_out", "startup_failure"].includes(job.state),
  };
}

/** A run belongs to one PR head. Never strip matrix parameters or assign positions to same-name jobs. */
export function attemptView(state: State) {
  const names = [...new Set(state.jobs.map((j) => j.name))];
  const jobs = state.jobs.filter((j) => j.name === state.name).sort((a, b) => b.attempt - a.attempt);
  const ambiguous = new Set(jobs.map((j) => j.attempt)).size !== jobs.length;
  const incomplete = state.partial || !!state.cursor;
  const choose = !ambiguous && !incomplete && jobs.length > 2;

  const pair = state.pair.length
    ? state.pair
    : jobs
        .slice(0, 2)
        .reverse()
        .map((j) => j.id);

  const visible = choose ? pair.flatMap((id) => jobs.filter((j) => j.id === id)) : jobs.slice().reverse();

  const notice = state.cursor
    ? "Load the remaining jobs to compare attempts."
    : state.partial
      ? "GitHub returned an incomplete history. Check the full run."
      : ambiguous
        ? "Several jobs share this name in one attempt. Open each job on GitHub to tell them apart."
        : !jobs.length
          ? "No matching job in this run."
          : jobs.length < state.latest
            ? `GitHub lists this job in ${jobs.length} of ${state.latest} workflow attempts.`
            : "";

  return {
    names: names.map((value) => ({ value, label: value })),
    visible,
    notice,
    ambiguous,
    choose,
    options: (index: number) =>
      jobs.map((j) => ({
        value: j.id,
        label: `Attempt ${j.attempt}`,
        description: [checkLook(j.state).label, duration(j)].filter(Boolean).join(" · "),
        disabled: j.id === pair[1 - index],
      })),
  };
}

/** Lives only while the attempts dialog is open. Loading metadata never reads logs. */
export class JobAttempts {
  #listeners = new Set<() => void>();
  #state: State;
  constructor(
    readonly api: AttemptApi,
    readonly pullRequestId: string,
    readonly headSha: string,
    readonly runId: string,
    name: string,
  ) {
    this.#state = {
      jobs: [],
      pair: [],
      name,
      cursor: "",
      latest: 0,
      busy: false,
      partial: false,
      problem: "",
      evidence: new Map(),
    };
  }
  read = () => this.#state;
  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);

    return () => {
      this.#listeners.delete(listener);
    };
  };
  #patch(fields: Partial<State>) {
    this.#state = { ...this.#state, ...fields };

    for (const listener of this.#listeners) listener();
  }

  selectJob(name: string) {
    this.#patch({ name, pair: [] });
  }

  selectAttempt(index: number, id: string) {
    const { visible } = attemptView(this.#state);
    this.#patch({ pair: visible.map((j, i) => (i === index ? id : j.id)) });
  }

  async load(refresh = false) {
    if (this.#state.busy) return;
    this.#patch({ busy: true, problem: "" });
    const { cursor, jobs, latest, partial } = this.#state;

    try {
      const result = await this.api.list(
        create(github.PullRequestPageRequestSchema, {
          kind: "attempts",
          pullRequestId: this.pullRequestId,
          headSha: this.headSha,
          resourceId: this.runId,
          cursor,
          refresh,
        }),
      );

      if (!result.includesAttempts) {
        this.#patch({ problem: "Update Canopy on the connected computer to see job attempts." });

        return;
      }

      if (
        result.page?.stale ||
        result.run?.id !== this.runId ||
        result.run.headSha !== this.headSha ||
        (latest && latest !== result.run.attempt) ||
        result.jobs.some((j) => j.headSha !== this.headSha || j.runId !== this.runId)
      )
        throw new ConnectError(changed, Code.FailedPrecondition);

      const all = [...jobs, ...result.jobs];

      if (new Set(all.map((j) => j.id)).size !== all.length) throw new ConnectError(changed, Code.FailedPrecondition);
      this.#patch({
        jobs: all,
        latest: result.run.attempt,
        cursor: result.page?.nextCursor ?? "",
        partial: partial || result.page?.completeness !== "complete",
      });
    } catch (cause) {
      this.#patch({
        problem: failure(cause),
        jobs: [],
        cursor: "",
        latest: 0,
        partial: false,
        pair: [],
        evidence: new Map(),
      });
    } finally {
      this.#patch({ busy: false });
    }
  }

  async showError(job: Job) {
    if (this.#state.evidence.get(job.id)?.loading) return;
    const loading = { loading: true, label: "Looking for the first error…" };
    this.#patch({ evidence: new Map(this.#state.evidence).set(job.id, loading) });

    const save = (detail: Evidence, invalidated: boolean) => {
      if (this.#state.evidence.get(job.id) !== loading) return;
      const entries = new Map(this.#state.evidence);

      // Discard excerpts and pending reads if the repository or permission changed.
      if (invalidated) {
        for (const [id, item] of entries) if (item.text || item.loading) entries.delete(id);
      }

      this.#patch({ evidence: entries.set(job.id, detail) });
    };

    try {
      const page = await this.api.error(
        create(github.PullRequestPageRequestSchema, {
          kind: "first_error",
          pullRequestId: this.pullRequestId,
          headSha: this.headSha,
          resourceId: job.id,
          runId: this.runId,
          runAttempt: job.attempt,
        }),
      );

      save(evidence(page), ["denied", "unavailable"].includes(page.errorSource));
    } catch (cause) {
      const code = ConnectError.from(cause).code;
      save(
        { label: failure(cause), retry: true },
        [Code.PermissionDenied, Code.NotFound, Code.FailedPrecondition, Code.Unauthenticated].includes(code),
      );
    }
  }
}
