import { github } from "@canopy/contracts";
import { toJson, type DescMessage, type MessageShape } from "@bufbuild/protobuf";
import { requestJson, type JsonBody } from "#lib/shared/http.ts";
import { objectOf, objectsOf, str, type JsonObject } from "#lib/shared/json.ts";
import { decode } from "#lib/shared/wire.ts";
import type { HomeState, TrackedHome, TrackedPage } from "#lib/features/tracked/tracked-feed.svelte.ts";
import type { MutationApi } from "@canopy/domain/github-mutations";
import { importPullRequestDraft } from "@canopy/domain/github-lifecycle";

const post = (operation: string, body: JsonBody) => requestJson("POST", `/api/github/${operation}`, body, 125_000);

export const image = async (pullRequestId: string, contentId: string, url: string) =>
  decode(github.PullRequestImageSchema, await post("image", { pullRequestId, contentId, url }));

const mutate = async (operation: string, r: github.PullRequestMutationRequest) =>
  decode(
    github.PullRequestMutationReceiptSchema,
    await post(operation, toJson(github.PullRequestMutationRequestSchema, r)),
  );

export const mutations: MutationApi = {
  rerunPullRequestChecks: (r) => mutate("rerun-checks", r),
  cancelPullRequestCheckRun: (r) => mutate("cancel-run", r),
  updatePullRequestDetails: (r) => mutate("update-details", r),
  requestPullRequestReviewers: (r) => mutate("request-reviewers", r),
  setPullRequestAssignees: (r) => mutate("set-assignees", r),
  setPullRequestLabels: (r) => mutate("set-labels", r),
  createPullRequest: (r) => mutate("create-pr", r),
  setPullRequestDraft: (r) => mutate("set-draft", r),
  mergePullRequest: (r) => mutate("merge", r),
  setPullRequestQueue: (r) => mutate("queue", r),
  setPullRequestAutoMerge: (r) => mutate("auto-merge", r),
  updatePullRequestBranch: (r) => mutate("update-branch", r),
  setPullRequestOpen: (r) => mutate("set-open", r),
  preparePullRequestMutation: (r) => mutate("prepare-mutation", r),
  getPullRequestMutation: async (r) =>
    decode(
      github.PullRequestMutationReceiptSchema,
      await post("mutation", toJson(github.PullRequestMutationRequestRefSchema, r)),
    ),
  createPullRequestComment: (r) => mutate("create-comment", r),
  replyPullRequestReviewThread: (r) => mutate("reply", r),
  updatePullRequestComment: (r) => mutate("update-comment", r),
  deletePullRequestComment: (r) => mutate("delete-comment", r),
  setPullRequestFileViewed: (r) => mutate("viewed", r),
  addPullRequestReviewComment: (r) => mutate("add-review-comment", r),
  submitPullRequestReview: (r) => mutate("submit-review", r),
  discardPullRequestReview: (r) => mutate("discard-review", r),
  setPullRequestReviewThreadResolved: (r) => mutate("resolve-thread", r),
};

export const createContext = async (r: github.PullRequestCreateContextRequest) =>
  decode(
    github.PullRequestCreateContextSchema,
    await post("create-context", toJson(github.PullRequestCreateContextRequestSchema, r)),
  );

export const draftContext = async (r: github.PullRequestCreateContextRequest) =>
  decode(
    github.PullRequestContextResponseSchema,
    await post("draft-context", toJson(github.PullRequestCreateContextRequestSchema, r)),
  );

export const agentDraft = async (r: github.PullRequestCreateContextRequest) =>
  importPullRequestDraft(
    JSON.stringify(await post("agent-draft", toJson(github.PullRequestCreateContextRequestSchema, r))),
  );

export const page = async <D extends DescMessage>(
  operation: string,
  schema: D,
  request: github.PullRequestPageRequest,
): Promise<MessageShape<D>> =>
  decode(schema, await post(operation, toJson(github.PullRequestPageRequestSchema, request)));

export const context = async (request: github.PreparePullRequestContextRequest) =>
  decode(
    github.PullRequestContextResponseSchema,
    await post("context", toJson(github.PreparePullRequestContextRequestSchema, request)),
  );

export const updateAccount = async (homeId: string) =>
  decode(github.GitHubUpdateAccountResponseSchema, await post("update-account", { homeId }));

export const setUpdateAccount = async (homeId: string, accountId: string, enabled: boolean) =>
  decode(github.GitHubUpdateAccountResponseSchema, await post("set-update-account", { homeId, accountId, enabled }));

export const accounts = async (homeId: string) =>
  decode(github.GitHubAccountsResponseSchema, await post("accounts", { homeId }));

export const begin = async (homeId: string, clientRequestId: string) =>
  decode(github.GitHubDeviceAuthResponseSchema, await post("begin", { homeId, clientRequestId }));

export const status = async (attemptId: string) =>
  decode(github.GitHubDeviceAuthResponseSchema, await post("status", { attemptId }));

export const cancel = async (attemptId: string) =>
  decode(github.GitHubDeviceAuthResponseSchema, await post("cancel", { attemptId }));

export const disconnect = async (accountId: string) =>
  decode(github.GitHubAccountResponseSchema, await post("disconnect", { accountId }));

export const usePat = async (homeId: string, connectorAccountId: string) =>
  decode(github.GitHubAccountResponseSchema, await post("pat", { homeId, connectorAccountId }));

export type AgentRepository = Pick<github.GetGitHubAgentAccessRequest, "accountId" | "repositoryId" | "repositoryName">;

export const agentAccess = async (repository: AgentRepository) =>
  decode(github.GitHubAgentAccessResponseSchema, await post("agent-access", repository));

export const setAgentAccess = async (
  repository: AgentRepository,
  projectIds: readonly string[],
  botIds: readonly string[],
  allowWrites: boolean,
  expectedRevision: bigint,
) =>
  decode(
    github.GitHubAgentAccessResponseSchema,
    await post("set-agent-access", {
      ...repository,
      projectIds,
      botIds,
      allowWrites,
      expectedRevision: String(expectedRevision),
    }),
  );

export const installations = async (accountId: string, page = 0, refresh = false) =>
  decode(github.GitHubInstallationsResponseSchema, await post("installations", { accountId, page, refresh }));

export const repositories = async (accountId: string, installationId: string, page = 0) =>
  decode(github.GitHubRepositoriesResponseSchema, await post("repositories", { accountId, installationId, page }));

export const repositoryAccount = async (homeId: string, repositoryName: string) =>
  decode(github.GitHubRepositoryAccountResponseSchema, await post("repository-account", { homeId, repositoryName }));

export const chooseAccount = async (
  homeId: string,
  repositoryName: string,
  accountId: string,
  expectedRevision: bigint,
) =>
  decode(
    github.GitHubRepositoryAccountResponseSchema,
    await post("choose-account", { homeId, repositoryName, accountId, expectedRevision: String(expectedRevision) }),
  );

export const pullRequests = async (threadId: string, pageSize = 20, offset = 0) =>
  decode(github.ThreadPullRequestsResponseSchema, await post("pull-requests", { threadId, pageSize, offset }));

export const repositoryPullRequests = async (threadId: string, query = "", includeClosed = false, cursor = "") =>
  decode(
    github.RepositoryPullRequestsResponseSchema,
    await post("repository-pull-requests", { threadId, query, includeClosed, cursor }),
  );

export const link = async (threadId: string, url: string, expectedRevision: bigint) =>
  decode(
    github.ThreadPullRequestsResponseSchema,
    await post("link", { threadId, url, expectedRevision: String(expectedRevision) }),
  );

export const unlink = async (threadId: string, pullRequestId: string, expectedRevision: bigint) =>
  decode(
    github.ThreadPullRequestsResponseSchema,
    await post("unlink", { threadId, pullRequestId, expectedRevision: String(expectedRevision) }),
  );

export const pullRequest = async (pullRequestId: string, refresh = false) =>
  decode(github.PullRequestSnapshotSchema, await post("pull-request", { pullRequestId, refresh }));

export const avatar = async (pullRequestId: string, url: string, accountId: string) =>
  decode(github.PullRequestAvatarSchema, await post("avatar", { pullRequestId, url, accountId }));

/** A pull request of the project list, with the gateway that listed it (`""`: this one). */
export type ProjectPullRequest = github.ProjectPullRequestRow & { homeId: string };

export type ProjectPullRequestSource = github.ProjectPullRequestSource & { homeId: string };

export type PullRequestState = "open" | "draft" | "merged" | "closed" | "all";

export interface PullRequestQuery {
  state: PullRequestState;
  query: string;
  projectId: string;
}

const homeStates: readonly HomeState[] = ["ready", "offline", "unsupported", "unavailable"];

function home(value: JsonObject): TrackedHome[] {
  const state = homeStates.find((candidate) => candidate === value["state"]);
  const detail = str(value["detail"]);

  return state ? [{ homeId: str(value["homeId"]), label: str(value["label"]), state, ...(detail && { detail }) }] : [];
}

/** One page of the pull requests of the owner's projects, merged across linked computers. */
export async function projectPullRequests(
  filters: PullRequestQuery,
  cursor: string,
  signal: AbortSignal,
): Promise<TrackedPage<ProjectPullRequest, ProjectPullRequestSource>> {
  const query = new URLSearchParams({ state: filters.state, limit: "30" });
  const text = filters.query.trim();

  if (filters.projectId) query.set("projectId", filters.projectId);

  if (text) query.set("query", text);

  if (cursor) query.set("cursor", cursor);
  const body = objectOf(await requestJson("GET", `/api/pull-requests?${query}`, undefined, 40_000, signal));

  return {
    items: objectsOf(body["items"]).map((item) => ({
      ...decode(github.ProjectPullRequestRowSchema, item),
      homeId: str(item["homeId"]),
    })),
    sources: objectsOf(body["sources"]).map((source) => ({
      ...decode(github.ProjectPullRequestSourceSchema, source),
      homeId: str(source["homeId"]),
    })),
    homes: objectsOf(body["homes"]).flatMap(home),
    nextCursor: str(body["nextCursor"]),
  };
}

/** Where a listed pull request opens: its Canopy record, or its GitHub page for a connector-only row. */
export async function resolveProjectPullRequest(row: ProjectPullRequest, signal?: AbortSignal) {
  const { homeId, repositoryName, repositoryKey, number, sourceId } = row;

  const body = await requestJson(
    "POST",
    "/api/pull-requests/resolve",
    { homeId, repositoryName, repositoryKey, number, sourceId },
    40_000,
    signal,
  );

  return decode(github.ResolveProjectPullRequestResponseSchema, body).destination;
}
