import { Code, ConnectError } from "@connectrpc/connect";
import { listOf, objectsOf, str, objectOf, type JsonObject } from "@canopy/domain/json";
import { diagnostic, type DiagnosticReason } from "../module-lists/diagnostics.ts";
import { GitHubBusy } from "./api-admission.ts";

export class GitHubHttpFailure extends Error {
  readonly reason: DiagnosticReason;
  readonly headers: Headers;
  constructor(
    readonly status: number,
    readonly retryAt: number,
    headers = new Headers(),
    reason?: DiagnosticReason,
  ) {
    super("GitHub request failed");
    this.reason = reason ?? httpReason(status, retryAt, headers);
    this.headers = new Headers();

    for (const name of ["x-ratelimit-remaining", "x-ratelimit-limit", "x-ratelimit-reset", "retry-after"]) {
      const value = headers.get(name);

      if (value) this.headers.set(name, value);
    }
  }
}

function httpReason(status: number, retryAt: number, headers: Headers): DiagnosticReason {
  if (retryAt || status === 429) return "rate_limited";

  if (status === 403 && /^required\b/i.test(headers.get("x-github-sso") ?? "")) return "sso_required";

  if (status === 403) return "permission_denied";

  if (status === 413) return "response_too_large";

  if (status === 404) return "repository_not_found_or_inaccessible";

  if (status === 401) return "reconnect_required";

  return "upstream_unavailable";
}

export function githubDiagnosticReason(cause: unknown): DiagnosticReason {
  if (cause instanceof GitHubHttpFailure) return cause.reason;

  if (cause instanceof GitHubBusy) return "capacity_busy";

  if (cause instanceof ConnectError) {
    if (cause.cause instanceof GitHubHttpFailure) return cause.cause.reason;

    if (cause.code === Code.PermissionDenied) return "permission_denied";

    if (cause.code === Code.DeadlineExceeded) return "deadline_exceeded";

    if (cause.code === Code.FailedPrecondition) return "reconnect_required";
  }

  if (cause instanceof Error && cause.name === "TimeoutError") return "deadline_exceeded";

  return "upstream_unavailable";
}

export function repositoryDenied(reason: DiagnosticReason) {
  return [
    "permission_denied",
    "repository_not_found_or_inaccessible",
    "repository_identity_changed",
    "sso_required",
  ].includes(reason);
}

export function graphErrorType(error: JsonObject) {
  return str(error["type"]) || str(objectOf(error["extensions"])["code"]);
}

export function repositoryGraphError(errors: readonly JsonObject[], alias: string) {
  const relevant = errors.filter((error) => {
    const path = listOf(error["path"]);

    return path.length === 1 && path[0] === alias;
  });

  if (relevant.some((error) => graphErrorType(error) === "FORBIDDEN")) return new GitHubHttpFailure(403, 0);

  if (relevant.some((error) => graphErrorType(error) === "NOT_FOUND")) return new GitHubHttpFailure(404, 0);

  return undefined;
}

export function graphRateFailure(value: JsonObject, headers: Headers, now: number) {
  if (!objectsOf(value["errors"]).some((error) => graphErrorType(error) === "RATE_LIMITED")) return undefined;
  const rate = objectOf(objectOf(value["data"])["rateLimit"]);
  const reset = Date.parse(str(rate["resetAt"])) || Number(headers.get("x-ratelimit-reset")) * 1_000;

  return new GitHubHttpFailure(
    429,
    Math.max(reset || 0, now + (Number(headers.get("retry-after")) || 60) * 1_000),
    headers,
  );
}

const githubFailureDetails: Partial<Record<DiagnosticReason, string>> = {
  upstream_unavailable: "Could not reach GitHub. Check the connection, then retry.",
  deadline_exceeded: "GitHub did not respond in time. Try again.",
  rate_limited: "GitHub is limiting requests. Try again after the limit resets.",
  sso_required: "Your organization requires single sign-on. Authorize your account for the organization on GitHub.",
  permission_denied: "GitHub denied access. Check the installation and repository permissions.",
  repository_not_found_or_inaccessible: "GitHub could not find or open this repository. Check repository permissions.",
};

export function githubFailure(cause: unknown) {
  if (cause instanceof ConnectError) return cause;
  const reason = githubDiagnosticReason(cause);

  const code = repositoryDenied(reason)
    ? Code.PermissionDenied
    : reason === "rate_limited"
      ? Code.ResourceExhausted
      : reason === "deadline_exceeded"
        ? Code.DeadlineExceeded
        : Code.Unavailable;

  const detail =
    cause instanceof GitHubHttpFailure && cause.retryAt
      ? `GitHub's request limit is reached. Retry after ${new Date(cause.retryAt).toLocaleTimeString("en-US")}.`
      : (githubFailureDetails[reason] ?? diagnostic(reason).detail);

  return new ConnectError(detail, code, undefined, undefined, cause);
}
