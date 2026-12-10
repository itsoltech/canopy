import { str, objectOf, objectsOf } from "@canopy/domain/json";
import { GitHubHttpFailure, repositoryDenied, repositoryGraphError } from "./http-failure.ts";
import { diagnostic, type SourceDiagnostic } from "../module-lists/diagnostics.ts";
import { githubRepository } from "../connectors/issue-providers/github-list.ts";
import { stringOrNumber } from "../connectors/issue-providers/list-common.ts";
import type { GitHubAccounts } from "./accounts.ts";

export interface IssueRepository {
  name: string;
  id: string;
}

export const validIssueRepository = (name: string) =>
  githubRepository.test(name) && !name.endsWith("/.") && !name.endsWith("/..");

function identityFailure(repository: IssueRepository, id: string, name: string) {
  if (!/^[1-9]\d*$/.test(id) || !validIssueRepository(name))
    return new GitHubHttpFailure(200, 0, undefined, "invalid_response");

  if (id !== repository.id || name.toLowerCase() !== repository.name)
    return new GitHubHttpFailure(403, 0, undefined, "repository_identity_changed");

  return undefined;
}

const repoScope = ({ id, name }: IssueRepository) => ({ repositoryId: id, repositoryName: name });

/** Live identity proof. Nothing is cached, so a stored or replayed page cannot prove itself. */
async function readIdentity(
  github: GitHubAccounts,
  account: string,
  repository: IssueRepository,
  signal: AbortSignal,
  authorize?: () => Promise<void>,
) {
  const current = await github.prs.client.readUncached(
    account,
    { path: `/repos/${repository.name}`, repoScope: repoScope(repository), ...(authorize && { authorize }) },
    signal,
  );

  const payload = objectOf(current);
  const failure = identityFailure(repository, stringOrNumber(payload["id"]), str(payload["full_name"]));

  if (failure) {
    if (repositoryDenied(failure.reason)) await github.prs.client.invalidateRepository(account, repoScope(repository));
    throw failure;
  }

  return payload;
}

export async function revalidateIssueRepository(
  github: GitHubAccounts,
  account: string,
  repository: IssueRepository,
  signal: AbortSignal,
) {
  await readIdentity(github, account, repository, signal);
}

export async function verifyIssueRepository(
  github: GitHubAccounts,
  account: string,
  repository: IssueRepository,
  check: () => Promise<void>,
  signal: AbortSignal,
) {
  await readIdentity(github, account, repository, signal, check);
}

/** Disabled Issues evidence for a 410 on the issues-list route: same repository and `has_issues` false. */
export async function issuesDisabled(
  github: GitHubAccounts,
  account: string,
  repository: IssueRepository,
  check: () => Promise<void>,
  signal: AbortSignal,
) {
  const current = await readIdentity(github, account, repository, signal, check);

  return current["has_issues"] === false;
}

/** One uncached GraphQL lookup proves several repository identities that produced search hits. */
export async function issueRepositoryIdentities(
  github: GitHubAccounts,
  account: string,
  repositories: readonly IssueRepository[],
  check: () => Promise<void>,
  signal: AbortSignal,
) {
  const variables: Record<string, string> = {};

  const fields = repositories.map(({ name }, index) => {
    const [owner = "", repo = ""] = name.split("/");
    variables[`owner${index}`] = owner;
    variables[`name${index}`] = repo;

    return `r${index}: repository(owner: $owner${index}, name: $name${index}) { databaseId nameWithOwner }`;
  });

  const failures = new Map<string, SourceDiagnostic>();

  if (!fields.length) return failures;

  const declaration = Object.keys(variables)
    .map((variable) => `$${variable}: String!`)
    .join(", ");

  const query = `query CanopyIssueRepositoryIdentities(${declaration}) { ${fields.join(" ")} }`;

  let limited: GitHubHttpFailure | undefined;

  const result = await github.prs.client.readUncached(
    account,
    {
      path: "/graphql",
      query,
      variables,
      authorize: check,
      priority: "listFirstPage",
      onGraphRateLimit: (failure) => {
        limited = failure;
      },
    },
    signal,
  );

  const envelope = objectOf(result);
  const data = objectOf(envelope["data"]);
  const errors = objectsOf(envelope["errors"]);
  const clean = envelope["errors"] === undefined || (Array.isArray(envelope["errors"]) && !envelope["errors"].length);

  for (const [index, repository] of repositories.entries()) {
    const alias = `r${index}`;
    const value = data[alias];
    const row = objectOf(value);

    const failure =
      repositoryGraphError(errors, alias) ??
      (value === null && clean
        ? new GitHubHttpFailure(404, 0)
        : identityFailure(repository, stringOrNumber(row["databaseId"]), str(row["nameWithOwner"])));

    if (!failure) continue;

    if (repositoryDenied(failure.reason)) await github.prs.client.invalidateRepository(account, repoScope(repository));
    const cause = failure.reason === "invalid_response" && limited ? limited : failure;
    failures.set(
      repository.name,
      diagnostic(cause.reason, { subject: repository.name, retryAt: cause.retryAt || undefined }),
    );
  }

  return failures;
}
