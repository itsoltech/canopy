import { objectsOf } from "@canopy/domain/json";
import { repositoryGraphError } from "./http-failure.ts";
import { backgroundFailure } from "../background-failure.ts";
import { create, fromJsonString, toJson, type DescMessage, type MessageShape } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { github } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { Schema } from "effect";
import type { GitHubPullRequests } from "./pull-requests.ts";
import type { GitHubRead } from "./client.ts";
import { githubFailure } from "./http.ts";
import { uuid } from "./records.ts";

const Cursor = Schema.Struct({ binding: Schema.String, position: Schema.String, snapshot: Schema.String });
export const digest = (text: string) => createHash("sha256").update(text).digest("hex");
export const invalidCursor = () => new ConnectError("This page changed. Refresh to continue.", Code.FailedPrecondition);
export const changesUpdated = () => new ConnectError("Changes updated. Refresh the files.", Code.FailedPrecondition);

/** Access is checked before cache; a cursor is authenticated for one owner/account/PR/filter/SHA. */
export async function readScope(
  prs: GitHubPullRequests,
  request: github.PullRequestPageRequest,
  kind: string,
  wait = false,
  verifiedSnapshot?: github.PullRequestSnapshot,
) {
  const { accounts, repositories, client } = prs;

  if (!uuid(request.pullRequestId)) throw new ConnectError("Pull request not found", Code.NotFound);
  const pr = await accounts.run((s) => s.prOwned(accounts.owner, request.pullRequestId));
  // Explicit refresh must wait for an expired Summary, including between mutation and receipt inspection.
  const snapshot = verifiedSnapshot ?? (await prs.load(pr.repository_name, pr.number, false, false, request.refresh));
  const { mapping, row } = await repositories.selected(pr.repository_name);
  const access = await accounts.access.token(row.id);

  if (
    snapshot.accountId !== row.id ||
    snapshot.accessRevision !== BigInt(access.row.revision) ||
    mapping.repository_id !== pr.repository_id ||
    snapshot.summary?.ref?.id !== pr.id
  )
    throw invalidCursor();
  const head = snapshot.summary?.headSha ?? "";

  if ((request.headSha && request.headSha !== head) || (request.baseSha && request.baseSha !== snapshot.baseSha))
    throw changesUpdated();

  if ((request.sinceReview || request.reviewedSha) && !["files", "diff"].includes(kind)) throw invalidCursor();

  const bind = (readKind: string, resource = request.resourceId) =>
    digest(
      JSON.stringify([
        accounts.owner,
        row.id,
        String(row.revision),
        String(mapping.revision),
        pr.id,
        head,
        snapshot.baseSha,
        readKind,
        filterBinding(request),
        resource,
        request.path,
      ]),
    );

  const binding = bind(kind);
  const { cursor, position, generation } = pageCursor(request.cursor, binding, access.token);

  const repoScope = { repositoryId: pr.repository_id, repositoryName: pr.repository_name };

  const page = pageInfo(snapshot, head, cursor, generation, () => accounts.http.now());

  async function validateAccess() {
    const current = await repositories.selected(pr.repository_name);

    if (
      current.row.id !== row.id ||
      current.row.revision !== row.revision ||
      current.mapping.repository_id !== pr.repository_id ||
      current.mapping.revision !== mapping.revision
    )
      throw invalidCursor();
  }

  async function read<D extends DescMessage>(schema: D, options: Omit<GitHubRead, "key">): Promise<MessageShape<D>> {
    const key = `${kind}:${pr.repository_id}:${pr.number}:${binding}:${digest(position)}`;
    using fence = client.memory.capture(accounts.owner, row.id, repoScope);
    const cached = await client.cached(row, key);
    fence.check();

    if (!request.refresh && !wait && cached?.payload && Number(new Date(cached.expires_at)) <= accounts.http.now()) {
      // The viewer already has verified data. Revalidate through the same durable single flight.
      void client
        .read(row.id, { ...options, key, repoScope })
        .catch(backgroundFailure("Could not revalidate the cached GitHub page"));

      return fromJsonString(schema, JSON.stringify(cached.payload));
    }

    try {
      const seen = BigInt(cached?.generation ?? 0);
      const value = await client.read(row.id, { ...options, key, seen, repoScope }, request.refresh);
      await validateAccess();
      fence.check();

      return fromJsonString(schema, JSON.stringify(value.payload));
    } catch (cause) {
      const error = githubFailure(cause);

      if (cached?.payload && [Code.Unavailable, Code.DeadlineExceeded, Code.ResourceExhausted].includes(error.code)) {
        await validateAccess();
        const current = await client.cached(row, key);

        fence.check();

        if (!current?.payload) throw error;

        const value = {
          ...current.payload,
          page: {
            ...Schema.decodeUnknownSync(Schema.JsonObject)(current.payload["page"]),
            stale: true,
            detail: error.rawMessage,
          },
        };

        return fromJsonString(schema, JSON.stringify(value));
      }

      throw error;
    }
  }

  return {
    prs,
    request,
    pr,
    repoScope,
    snapshot,
    mapping,
    row,
    binding,
    head,
    position,
    cursor,
    page,
    read,
    fresh: async () => {
      await freshPage(prs, pr.repository_name, pr.number, head, snapshot.baseSha);
      await validateAccess();
    },
    replyCursor: (id: string, next: string) => cursor(next, bind("reviews", id)),
    root: `/repos/${pr.repository_name}`,
    variables: { owner: pr.repository_name.split("/")[0]!, name: pr.repository_name.split("/")[1]!, number: pr.number },
  };
}

export type ReadScope = Awaited<ReturnType<typeof readScope>>;

async function freshPage(prs: GitHubPullRequests, repository: string, number: number, head: string, base: string) {
  const current = await prs.load(repository, number, true);

  if (current.summary?.headSha !== head || current.baseSha !== base) throw changesUpdated();

  if (current.stale) throw new ConnectError("Connect to load this page. Retry when connected.", Code.Unavailable);
}

function pageCursor(value: string, binding: string, token: string) {
  const sign = (text: string) => createHmac("sha256", token).update(text).digest();

  const { position, snapshot: generation } = value
    ? parseCursor(value, binding, sign)
    : { position: "", snapshot: Bun.randomUUIDv7() };

  const cursor = (next: string, cursorBinding = binding) => {
    if (!next) return "";

    const text = Buffer.from(JSON.stringify({ binding: cursorBinding, position: next, snapshot: generation })).toString(
      "base64url",
    );

    return `${text}.${sign(text).toString("base64url")}`;
  };

  return { cursor, position, generation };
}

function parseCursor(value: string, binding: string, sign: (text: string) => Uint8Array) {
  try {
    if (value.length > 8192) throw invalidCursor();
    const [text = "", signature = ""] = value.split(".");
    const expected = sign(text);
    const actual = Buffer.from(signature, "base64url");

    if (actual.length !== expected.length || !timingSafeEqual(expected, actual)) throw invalidCursor();
    const cursor = Schema.decodeUnknownSync(Cursor)(JSON.parse(Buffer.from(text, "base64url").toString()));

    if (cursor.binding !== binding) throw invalidCursor();

    return cursor;
  } catch {
    throw invalidCursor();
  }
}

const filterBinding = (r: github.PullRequestPageRequest) => [
  r.kind,
  r.author,
  r.oldestFirst,
  r.commitSha,
  ...(r.sinceReview || r.reviewedSha ? [r.sinceReview, r.reviewedSha] : []),
];

export const jsonMessage = <D extends DescMessage>(schema: D, value: MessageShape<D>) =>
  Schema.decodeUnknownSync(Schema.JsonObject)(toJson(schema, value));

export function graphErrors(value: Schema.JsonObject) {
  const errors = objectsOf(value["errors"]);
  const denied = repositoryGraphError(errors, "repository");

  if (denied) throw githubFailure(denied);

  return errors.length > 0;
}

function pageInfo(
  snapshot: github.PullRequestSnapshot,
  head: string,
  cursor: (next: string) => string,
  generation: string,
  now: () => number,
) {
  return (next = "", partial = false, detail = "") =>
    create(github.PullRequestPageInfoSchema, {
      nextCursor: cursor(next),
      headSha: head,
      baseSha: snapshot.baseSha,
      completeness: partial ? "partial" : "complete",
      detail,
      stale: snapshot.stale,
      verifiedAt: timestampFromDate(new Date(now())),
      snapshot: generation,
    });
}
