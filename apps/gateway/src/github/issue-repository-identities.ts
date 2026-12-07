import { str, objectOf, type JsonObject } from "@canopy/domain/json";
import { Code, ConnectError } from "@connectrpc/connect";
import { githubRepository } from "../connectors/issue-providers/github-list.ts";
import { stringOrNumber } from "../connectors/issue-providers/list-common.ts";
import type { GitHubAccounts } from "./accounts.ts";
import { digest } from "./read-scope.ts";

export interface IssueRepository {
  name: string;
  id: string;
}

export const validIssueRepository = (name: string) =>
  githubRepository.test(name) && !name.endsWith("/.") && !name.endsWith("/..");

function isRepository(repository: IssueRepository, id: string, name: string) {
  return id === repository.id && name.toLowerCase() === repository.name;
}

function verifyRepository(repository: IssueRepository, payload: JsonObject) {
  if (!isRepository(repository, stringOrNumber(payload["id"]), str(payload["full_name"])))
    throw new ConnectError("Repository access changed", Code.PermissionDenied);
}

export async function revalidateIssueRepository(
  github: GitHubAccounts,
  account: string,
  repository: IssueRepository,
  signal: AbortSignal,
) {
  const current = await github.prs.client.readUncached(account, { path: `/repos/${repository.name}` }, signal);
  verifyRepository(repository, current);
}

export async function verifyIssueRepository(
  github: GitHubAccounts,
  account: string,
  repository: IssueRepository,
  check: () => Promise<void>,
  signal: AbortSignal,
) {
  const current = await github.prs.client.read(account, {
    key: `repository:${repository.name}:identity`,
    path: `/repos/${repository.name}`,
    signal,
    authorize: check,
    ttl: 30_000,
  });

  verifyRepository(repository, current.payload ?? {});
}

/** One GraphQL lookup handles the catalogue's independent repository identities on a cold list. */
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

  const declaration = Object.keys(variables)
    .map((variable) => `$${variable}: String!`)
    .join(", ");

  const query = `query CanopyIssueRepositoryIdentities(${declaration}) { ${fields.join(" ")} }`;

  const result = await github.prs.client.read(account, {
    key: `issues:identities:${digest(JSON.stringify(repositories))}`,
    path: "/graphql",
    query,
    variables,
    signal,
    authorize: check,
    ttl: 30_000,
  });

  const data = objectOf(result.payload?.["data"]);

  if (!fields.length || !Object.hasOwn(data, "r0")) return;

  return new Set(
    repositories.flatMap((repository, index) => {
      const row = objectOf(data[`r${index}`]);

      return isRepository(repository, stringOrNumber(row["databaseId"]), str(row["nameWithOwner"]))
        ? [repository.name]
        : [];
    }),
  );
}
