import { create } from "@bufbuild/protobuf";
import { github, type Item } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { localThreadArtifacts } from "../store/thread-artifacts.ts";
import { uuidSet } from "../store/storage-sql.ts";
import { pullRequestCheckPages } from "./check-watch-read.ts";
import type { GitHubPullRequests } from "./pull-requests.ts";
import { uuid } from "./records.ts";
import type { AcceptanceScope } from "./store-acceptance.ts";

export const evidenceChanged = () =>
  new ConnectError("The evidence changed. Refresh the pull request and review it again.", Code.Aborted);

interface Page {
  key: string;
  generation: bigint;
  snapshot: string;
}

/** Never freeze a provider's output, expiring signed URL or log text in a decision. */
function checkSource(check: github.PullRequestCheck) {
  const url = URL.parse(check.url);
  const link = url?.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash ? url.href : "";

  return create(github.PullRequestCheckSchema, {
    nodeId: check.nodeId,
    name: check.name.slice(0, 256),
    provider: check.provider.slice(0, 128),
    runId: check.runId,
    state: check.state,
    headSha: check.headSha,
    url: link.length <= 1024 ? link : "",
  });
}

export async function acceptanceChecks(
  prs: GitHubPullRequests,
  scope: AcceptanceScope,
  snapshot: github.PullRequestSnapshot,
  refresh: boolean,
  signal: AbortSignal,
) {
  const checks = new Map<string, github.PullRequestCheck>();
  const pages: Page[] = [];
  let more = false;
  let incomplete = false;

  for await (const { scope: page, result } of pullRequestCheckPages(prs, scope.pr, snapshot, refresh, signal)) {
    const info = result.page;

    if (!info || info.headSha !== scope.head || info.stale || page.pageRead.generation === undefined)
      throw new ConnectError("Canopy couldn’t verify the checks. Refresh the pull request.", Code.Unavailable);

    pages.push({ key: page.pageRead.key, generation: page.pageRead.generation, snapshot: info.snapshot });
    more = Boolean(info.nextCursor);

    if (info.completeness !== "complete") {
      incomplete = true;
      continue;
    }

    for (const check of result.checks) {
      if (!check.nodeId || check.nodeId.length > 256 || check.headSha !== scope.head) {
        incomplete = true;
        continue;
      }

      if (checks.has(check.nodeId)) throw evidenceChanged();
      checks.set(check.nodeId, checkSource(check));
    }
  }

  return { checks, pages, incomplete: incomplete || more };
}

/** A rerun can replace a page while the next page is still loading, even on the same head. */
export function verifyCheckPages(scope: AcceptanceScope, pages: Page[]) {
  return SqlClient.SqlClient.use((sql) =>
    Effect.forEach(
      pages,
      (page) =>
        Effect.gen(function* () {
          const current = yield* sql`SELECT 1 FROM github_pr_cache
        WHERE owner_user_id=${scope.owner} AND account_id=${scope.account}
          AND access_revision=CAST(${scope.accessRevision} AS BIGINT) AND cache_key=${page.key}
          AND generation=CAST(${page.generation} AS BIGINT) AND expires_at>${new Date(scope.now())}
          AND payload->'page'->>'snapshot'=${page.snapshot}`;

          if (!current.length) return yield* Effect.fail(evidenceChanged());
        }),
      { discard: true },
    ),
  );
}

function manifestSource(item: Item, ref: github.AcceptanceArtifact, available: Set<string>) {
  const { itemId, content } = item;
  const { attachmentId, visualId, version } = ref;

  if (content.case === "visual") {
    const visual = content.value;

    if (attachmentId || !visualId || visualId !== visual.visualId || version !== visual.version) return;

    return create(github.AcceptanceArtifactSchema, {
      itemId,
      visualId,
      version,
      kind: "visual",
      title: visual.title.slice(0, 256),
    });
  }

  if (visualId || version || !available.has(attachmentId)) return;

  if (content.case === "imageGallery") {
    const image = content.value.images.find((i) => i.attachmentId === attachmentId);

    if (!image) return;

    return create(github.AcceptanceArtifactSchema, {
      itemId,
      attachmentId,
      kind: "image",
      title: (image.caption || image.alt || image.name).slice(0, 256),
    });
  }

  if (content.case === "publishedVideo" && content.value.attachment?.id === attachmentId)
    return create(github.AcceptanceArtifactSchema, {
      itemId,
      attachmentId,
      kind: "video",
      title: (content.value.caption || content.value.attachment.name).slice(0, 256),
    });

  return undefined;
}

/** Resolve only the selected artifacts. Apply the same visibility rules as the thread's Artifacts section. */
export function acceptanceArtifacts(scope: AcceptanceScope, refs: github.AcceptanceArtifact[]) {
  return Effect.gen(function* () {
    const resolved = new Map<github.AcceptanceArtifact, github.AcceptanceArtifact>();

    if (!refs.length) return resolved;

    const items = yield* localThreadArtifacts(
      scope.owner,
      scope.thread,
      refs.map((r) => r.itemId),
    );

    const sql = yield* SqlClient.SqlClient;
    const ids = refs.flatMap((r) => (uuid(r.attachmentId) ? [r.attachmentId] : []));

    const files = ids.length
      ? yield* sql<{ id: string }>`SELECT a.id FROM attachments a JOIN blobs b USING(sha256)
      WHERE a.owner_user_id=${scope.owner} AND a.thread_id=${scope.thread} AND b.data IS NOT NULL
        AND a.id IN (${uuidSet(sql, ids)})`
      : [];

    const available = new Set(files.map((file) => file.id));

    for (const ref of refs) {
      const item = items.find((i) => i.itemId === ref.itemId);
      const source = item && manifestSource(item, ref, available);

      if (source) resolved.set(ref, source);
    }

    return resolved;
  });
}
