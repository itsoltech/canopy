import { create, toJsonString } from "@bufbuild/protobuf";
import { github } from "@canopy/contracts";
import { digest, type ReadScope } from "./read-scope.ts";
import { terminalSnapshot, type ProbeSignal } from "./watch-probes.ts";
import type { GitHubPullRequests } from "./pull-requests.ts";
import { CATALOGUE_TTL_MS } from "./catalogue.ts";

export interface WatchVersion {
  account: string;
  access: bigint;
  mapping: bigint;
  generation: bigint;
  verifiedAt: number;
}

/** A matching version can only skip work. It never authorizes a read, delivery or decision. */
export async function unchangedWatches(prs: GitHubPullRequests, candidates: Map<string, WatchVersion>) {
  const unchanged = new Set<string>();

  if (!candidates.size) return unchanged;
  const { owner, run, http } = prs.accounts;

  const rows = await run((s) =>
    s.watchVersions(owner, [...candidates.keys()], new Date(http.now() - CATALOGUE_TTL_MS)),
  );

  for (const row of rows) {
    const expected = candidates.get(row.id);

    if (
      expected &&
      expected.account === row.account_id &&
      expected.access === row.access_revision &&
      expected.mapping === row.mapping_revision &&
      expected.generation === row.generation &&
      expected.verifiedAt === Number(new Date(row.verified_at))
    )
      unchanged.add(row.id);
  }

  return unchanged;
}

export function watchScopeChanged(previous: github.PullRequestSnapshot, scope: ReadScope) {
  return (
    previous.accountId !== scope.snapshot.accountId ||
    previous.accessRevision !== scope.snapshot.accessRevision ||
    previous.summary?.headSha !== scope.head ||
    previous.baseSha !== scope.snapshot.baseSha ||
    terminalSnapshot(previous) !== terminalSnapshot(scope.snapshot)
  );
}

export function watchUpdate(
  signals: ReadonlyMap<string, ProbeSignal>,
  snapshot: github.PullRequestSnapshot,
  invalidated: string[],
) {
  const revision = digest(
    JSON.stringify([
      toJsonString(
        github.PullRequestSnapshotSchema,
        create(github.PullRequestSnapshotSchema, {
          ...snapshot,
          summary: snapshot.summary ? { ...snapshot.summary, verifiedAt: undefined } : undefined,
        }),
      ),
      [...signals].map(([key, value]) => [key, value.revision]),
    ]),
  );

  return create(github.PullRequestUpdateSchema, { snapshot, revision, invalidated });
}
