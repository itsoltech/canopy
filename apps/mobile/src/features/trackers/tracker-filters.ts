import { create, fromJsonString, toJsonString } from "@bufbuild/protobuf";
import { connectors, github, type ui } from "@canopy/contracts";
import { splitId } from "@canopy/domain/computers";
import { File, Paths } from "expo-file-system";
import { defaults, type Filters, type Tracker, type Field, type Source } from "./tracker-data";

const file = (kind: Tracker, device: string) =>
  new File(Paths.cache, `tracker-${kind === "Issues" ? "issues" : "prs"}-${device}.json`);

/** Keep only filters. Searches, cursors and work history never enter preferences. */
export async function savedFilters(kind: Tracker, device: string): Promise<Filters> {
  try {
    const raw = await file(kind, device).text();

    if (kind === "Issues") {
      const { state, projectId, sourceId, assignee, provider, repository, author } = fromJsonString(
        connectors.ListIssuesRequestSchema,
        raw,
      );

      return { ...defaults, state: state || "open", projectId, sourceId, assignee, provider, repository, author };
    }

    const { state, projectId, repository, involvement, reviewStatus, checksStatus, linkedOnly } = fromJsonString(
      github.ListProjectPullRequestsRequestSchema,
      raw,
    );

    return {
      ...defaults,
      state: state || "open",
      projectId,
      repository,
      involvement,
      reviewStatus,
      checksStatus,
      linkedOnly: linkedOnly ? "linked" : "",
    };
  } catch {
    return defaults;
  }
}

export async function saveFilters(kind: Tracker, device: string, f: Filters) {
  const {
    state,
    projectId,
    sourceId,
    assignee,
    provider,
    repository,
    author,
    involvement,
    reviewStatus,
    checksStatus,
    linkedOnly,
  } = f;

  const raw =
    kind === "Issues"
      ? toJsonString(
          connectors.ListIssuesRequestSchema,
          create(connectors.ListIssuesRequestSchema, {
            state,
            projectId,
            sourceId,
            assignee,
            provider,
            repository,
            author,
          }),
        )
      : toJsonString(
          github.ListProjectPullRequestsRequestSchema,
          create(github.ListProjectPullRequestsRequestSchema, {
            state,
            projectId,
            repository,
            involvement,
            reviewStatus,
            checksStatus,
            linkedOnly: !!linkedOnly,
          }),
        );

  await file(kind, device).write(raw);
}

export function changeFilter(filters: Filters, key: Field, value: string, projects: ui.Project[], accounts: Source[]) {
  const next = { ...filters, [key]: value };
  const provider = accounts.find((s) => s.account?.sourceId === next.sourceId)?.account?.provider;

  if (key === "provider" && value && provider && value !== provider) next.sourceId = "";

  if (key === "sourceId" && provider && next.provider !== provider) next.provider = "";

  if (key === "repository" && value) {
    if (next.provider !== "github") next.provider = "";

    if (provider && provider !== "github") next.sourceId = "";
  } else if (
    (key === "provider" && value && value !== "github") ||
    (key === "sourceId" && provider && provider !== "github")
  )
    next.repository = "";
  const { projectId, sourceId } = next;

  if (!projectId || !sourceId) return next;
  const node = splitId(sourceId).node;
  const projectNode = splitId(projectId).node;

  const fit = projectNode
    ? projectNode === node
    : !node || projects.find((p) => p.id === projectId)?.workspaces.some((w) => splitId(w.workerId).node === node);

  if (!fit) next[key === "sourceId" ? "projectId" : "sourceId"] = "";

  return next;
}
