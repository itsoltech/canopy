import { listOf, objectOf, objectsOf, str, type JsonObject, type JsonValue } from "@canopy/domain/json";
import { Option, Schema } from "effect";
import { GitHubHttpFailure } from "./http-failure.ts";
import type { ProjectPrBrowseState } from "./project-pr-state.ts";
import type { ProjectPrNativeAccess } from "./store-project-repositories.ts";
import { pullRequestUrl } from "./repository-accounts.ts";

const loginPattern = /^[a-z\d][a-z\d-]{0,38}(?:\[bot\])?$/i;
const teamSlug = /^[a-z\d][\w.-]{0,99}$/i;
const actorsPerField = 10;
export const prPageSize = 30;

const Pull = Schema.decodeUnknownOption(
  Schema.Struct({
    number: Schema.Int,
    url: Schema.String,
    title: Schema.String,
    state: Schema.Literals(["OPEN", "CLOSED", "MERGED"]),
    isDraft: Schema.Boolean,
    updatedAt: Schema.String,
    createdAt: Schema.optional(Schema.String),
    headRefName: Schema.optional(Schema.String),
  }),
);

const decodeFlag = Schema.decodeUnknownOption(Schema.Boolean);

const prFields = `number title url state isDraft updatedAt author { login } viewerDidAuthor reviewDecision
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
  assignees(first: 10) { nodes { login } pageInfo { hasNextPage } }
  reviewRequests(first: 10) {
    nodes { requestedReviewer { __typename ... on User { login } ... on Team { slug organization { login } } } }
    pageInfo { hasNextPage }
  }`;

export const prBrowseFields = `pulls: pullRequests(first: 30, orderBy: {field: UPDATED_AT, direction: DESC},
  states: $states, after: $after) { nodes { createdAt headRefName ${prFields} } pageInfo { hasNextPage endCursor } }`;

export const prLinkedAlias = (index: number) => `linked${index}`;

export const prLinkedFields = (count: number) =>
  Array.from({ length: count }, (_, i) => `${prLinkedAlias(i)}:pullRequest(number: $number${i}) { ${prFields} }`).join(
    " ",
  );

export interface ProjectPrItem {
  number: number;
  url: string;
  title: string;
  state: string;
  author: string;
  updatedAt: Date;
  createdAt?: number;
  branch?: string;
  checksState: string;
  reviewDecision: string;
  assignees?: string[];
  requestedReviewers?: { kind: "user" | "team" | "other"; key: string; label: string }[];
  viewerRelations?: string[];
  unknownFields?: string[];
}

export const canonicalPrUrl = (repository: string, number: number) => `https://github.com/${repository}/pull/${number}`;
export const prLogin = (value: string) => (loginPattern.test(value) ? value : "");

export const prUnknownFields = [
  "viewer_authored",
  "viewer_assigned",
  "viewer_review_requested",
  "assignees",
  "requested_reviewers",
  "review_decision",
  "checks_state",
];

export const invalidPrResponse = () => new GitHubHttpFailure(200, 0, undefined, "invalid_response");

function prefix(path: readonly JsonValue[], match: readonly JsonValue[]) {
  return path.length <= match.length
    ? path.every((segment, i) => segment === match[i])
    : match.every((segment, i) => segment === path[i]);
}

function failed(paths: readonly (readonly JsonValue[])[], field: readonly JsonValue[]) {
  return paths.some((path) => prefix(path, field));
}

function visible(paths: readonly (readonly JsonValue[])[], path: readonly JsonValue[]) {
  return !paths.some((error) => error.length <= path.length && prefix(error, path));
}

function readConnection<T>(value: JsonValue | undefined, read: (node: JsonValue, i: number) => T[]) {
  const connection = objectOf(value);
  const nodes = listOf(connection["nodes"]);
  const values = nodes.slice(0, actorsPerField).flatMap(read);

  const complete =
    Array.isArray(connection["nodes"]) &&
    objectOf(connection["pageInfo"])["hasNextPage"] === false &&
    values.length === nodes.length &&
    nodes.length <= actorsPerField;

  return { values, complete };
}

function reviewers(value: JsonValue): NonNullable<ProjectPrItem["requestedReviewers"]> {
  const actor = objectOf(objectOf(value)["requestedReviewer"]);
  const kind = str(actor["__typename"]);

  if (kind === "User") {
    const label = prLogin(str(actor["login"]));

    return label ? [{ kind: "user", key: label.toLowerCase(), label }] : [];
  }

  if (kind === "Team") {
    const org = prLogin(str(objectOf(actor["organization"])["login"]));
    const slug = str(actor["slug"]);
    const label = `${org}/${slug}`;

    return org && teamSlug.test(slug) ? [{ kind: "team", key: label.toLowerCase(), label }] : [];
  }

  return /^[a-z][a-z\d]{0,40}$/i.test(kind) ? [{ kind: "other", key: kind.toLowerCase(), label: kind }] : [];
}

function projections(value: JsonObject, viewer: string, errors: readonly (readonly JsonValue[])[]) {
  const author = visible(errors, ["author", "login"]) ? prLogin(str(objectOf(value["author"])["login"])) : "";

  const assignees = readConnection(value["assignees"], (node, i) => {
    const login = visible(errors, ["assignees", "nodes", i, "login"]) ? prLogin(str(objectOf(node)["login"])) : "";

    return login ? [login] : [];
  });

  const requests = readConnection(value["reviewRequests"], (node, i) =>
    failed(errors, ["reviewRequests", "nodes", i]) ? [] : reviewers(node),
  );

  const mine = viewer.toLowerCase();

  const authored = visible(errors, ["viewerDidAuthor"])
    ? Option.getOrUndefined(decodeFlag(value["viewerDidAuthor"]))
    : undefined;

  const assigned = assignees.values.some((login) => login.toLowerCase() === mine);
  const requested = requests.values.some((actor) => actor.kind === "user" && actor.key === mine);
  const assigneesKnown = assignees.complete && !failed(errors, ["assignees"]);
  const reviewersKnown = requests.complete && !failed(errors, ["reviewRequests"]);

  const viewerRelations = [
    ...(authored === true || (authored !== false && mine && author.toLowerCase() === mine) ? ["authored"] : []),
    ...(mine && assigned ? ["assigned"] : []),
    ...(mine && requested ? ["review_requested"] : []),
  ];

  const review = value["reviewDecision"];
  const head = objectOf(objectOf(listOf(objectOf(value["commits"])["nodes"])[0])["commit"]);
  const checks = head["statusCheckRollup"];
  const checksState = str(objectOf(checks)["state"]).toLowerCase();
  const reviewDecision = str(review).toLowerCase();

  const reviewKnown =
    !failed(errors, ["reviewDecision"]) &&
    (review === null || ["approved", "changes_requested", "review_required"].includes(reviewDecision));

  const checksKnown =
    !failed(errors, ["commits"]) &&
    (checks === null || ["success", "failure", "error", "pending", "expected"].includes(checksState));

  return {
    author,
    reviewDecision: reviewKnown ? reviewDecision : "",
    checksState: checksKnown && checksState ? checksState : "unavailable",
    assignees: [...new Set(assignees.values)],
    requestedReviewers: [...new Map(requests.values.map((actor) => [`${actor.kind}:${actor.key}`, actor])).values()],
    viewerRelations,
    unknownFields: [
      ...(authored === undefined && (!mine || !author) ? ["viewer_authored"] : []),
      ...(!mine || (!assigneesKnown && !assigned) ? ["viewer_assigned"] : []),
      ...(!mine || (!reviewersKnown && !requested) ? ["viewer_review_requested"] : []),
      ...(!assigneesKnown ? ["assignees"] : []),
      ...(!reviewersKnown ? ["requested_reviewers"] : []),
      ...(!reviewKnown ? ["review_decision"] : []),
      ...(!checksKnown ? ["checks_state"] : []),
    ],
  };
}

function readPull(
  value: JsonValue | undefined,
  repository: string,
  viewer: string,
  errors: readonly (readonly JsonValue[])[],
): ProjectPrItem | undefined {
  const pull = Option.getOrUndefined(Pull(value));

  if (!pull) return;
  const updatedAt = new Date(pull.updatedAt);

  try {
    const target = pullRequestUrl(pull.url);

    if (target.name.toLowerCase() !== repository || target.number !== pull.number || !Number.isFinite(+updatedAt))
      return;
  } catch {
    return;
  }

  return {
    number: pull.number,
    url: canonicalPrUrl(repository, pull.number),
    title: pull.title.slice(0, 512),
    state: pull.state === "OPEN" && pull.isDraft ? "draft" : pull.state.toLowerCase(),
    updatedAt,
    ...(pull.createdAt && !failed(errors, ["createdAt"]) && { createdAt: Date.parse(pull.createdAt) }),
    ...(pull.headRefName && !failed(errors, ["headRefName"]) && { branch: pull.headRefName.slice(0, 512) }),
    ...projections(objectOf(value), viewer, errors),
  };
}

function responseParts(value: JsonObject) {
  const repository = objectOf(objectOf(value["data"])["repository"]);
  const errors = objectsOf(value["errors"]).map((error) => listOf(error["path"]));

  return { repository, errors };
}

function nested(paths: readonly (readonly JsonValue[])[], within: readonly JsonValue[]) {
  return paths.flatMap((path) => (prefix(path, within) ? [path.slice(within.length)] : []));
}

export function parsePrBrowse(value: JsonObject, name: string, viewer: string) {
  const { repository, errors } = responseParts(value);
  const pulls = objectOf(repository["pulls"]);
  const nodes = pulls["nodes"];

  if (!Array.isArray(nodes)) throw invalidPrResponse();

  const items = nodes.slice(0, prPageSize).flatMap((node, i) => {
    const item = readPull(node, name, viewer, nested(errors, ["repository", "pulls", "nodes", i]));

    return item ? [item] : [];
  });

  const pageInfo = objectOf(pulls["pageInfo"]);

  return {
    items,
    incomplete: items.length !== nodes.length,
    hasNext: pageInfo["hasNextPage"] === true,
    validPageInfo:
      Option.isSome(decodeFlag(pageInfo["hasNextPage"])) && !failed(errors, ["repository", "pulls", "pageInfo"]),
    next: str(pageInfo["endCursor"]),
  };
}

export function parseLinkedPrs(value: JsonObject, name: string, viewer: string, numbers: readonly number[]) {
  const { repository, errors } = responseParts(value);
  let incomplete = false;

  const items = numbers.flatMap((number, i) => {
    const alias = prLinkedAlias(i);
    const raw = repository[alias];
    const relevant = nested(errors, ["repository", alias]);
    const item = readPull(raw, name, viewer, relevant);

    if (item?.number === number) return [item];

    if (raw !== null || relevant.length) incomplete = true;

    return [];
  });

  return { items, incomplete };
}

interface NativePrRead {
  owner: string;
  scope: string;
  access: ProjectPrNativeAccess;
  force: boolean;
  background?: boolean;
  authorize: () => Promise<void>;
}

export type NativePrWave =
  | { signal: AbortSignal; cacheOnly: true }
  | { signal: AbortSignal; cacheOnly?: false; deadline: number };

export interface NativePrBrowse extends NativePrRead {
  state: ProjectPrBrowseState;
  after?: string;
}

export interface NativePrLinked extends NativePrRead {
  numbers: number[];
}

export function batchControl(read: NativePrRead, control: NativePrWave) {
  return {
    signal: control.signal,
    ...(!control.cacheOnly && { deadline: control.deadline }),
    force: read.force,
    accountId: read.access.account_id,
    accessRevision: BigInt(read.access.account_revision),
  };
}

export function batchScope(read: NativePrRead, family: string) {
  const { owner, scope, access } = read;

  return JSON.stringify([owner, scope, access.mapping_revision, family]);
}

export function repositoryBatchSlice(read: NativePrRead) {
  return {
    repositoryId: read.access.repository_id,
    repositoryName: read.access.repository_name,
    authorize: read.authorize,
  };
}

export function nativeWaveGroups<T extends NativePrBrowse | NativePrLinked>(reads: readonly T[]) {
  const byScope = Map.groupBy(reads, (read) =>
    JSON.stringify([
      read.access.account_id,
      read.access.account_revision,
      read.force,
      read.background,
      batchScope(read, "state" in read ? read.state : `linked:${read.numbers.length}`),
    ]),
  );

  const maximumAliases = 4;
  const groups: T[][] = [];

  for (const members of byScope.values())
    for (let i = 0; i < members.length; i += maximumAliases) groups.push(members.slice(i, i + maximumAliases));

  return groups;
}
