import { publishInBatches, refreshProjections } from "./projection-refresh.ts";
import type { AccessScope } from "./store-pr-projection.ts";
import { backgroundFailure } from "../background-failure.ts";
import { detachDatabaseScope } from "../database-runner.ts";
import { create, fromJsonString, toJson } from "@bufbuild/protobuf";
import { github } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Schema } from "effect";
import type { GitHubAccounts } from "./accounts.ts";
import { GitHubClient, type GitHubRead } from "./client.ts";
import { GitHubRepositoryAccounts, pullRequestUrl } from "./repository-accounts.ts";
import { SUMMARY_QUERY, summarySnapshot, pullRequestCreatedAt, partialSnapshot } from "./pull-request-query.ts";
import { githubFailure } from "./http.ts";
import { uuid, type AccountRow } from "./records.ts";
import { refreshLinked, recordRefreshFailure, rememberSummary } from "./last-known.ts";
import { refreshLinkedBatch } from "./linked-batch.ts";

type PrefetchedSummary = NonNullable<GitHubRead["prefetched"]> & { accountId: string };

const viewerPermission = Schema.decodeUnknownSync(
  Schema.Struct({
    data: Schema.NullOr(
      Schema.Struct({
        repository: Schema.NullOr(Schema.Struct({ viewerPermission: Schema.optional(Schema.NullOr(Schema.String)) })),
      }),
    ),
  }),
);

/** Local links are durable; private summaries remain bound to the selected account/access revision. */
export class GitHubPullRequests {
  readonly client;
  readonly repositories;
  #refreshing = false;
  readonly publish: (ids: readonly string[]) => Promise<void>;

  constructor(
    readonly accounts: GitHubAccounts,
    publish: (ids: readonly string[]) => Promise<void>,
  ) {
    this.publish = publishInBatches(publish);
    this.client = new GitHubClient(accounts.access, undefined, accounts.runtime, this.publish);
    this.repositories = new GitHubRepositoryAccounts(accounts, this.client, (repository) =>
      this.changed({ repository, revisionChanged: true }),
    );
  }
  async changed(scope: AccessScope) {
    await refreshProjections(this.accounts, this.publish, scope);
  }
  pullRequestChanged(pr: string) {
    return refreshProjections(this.accounts, this.publish, { pr });
  }
  async list(threadId: string, pageSize = 20, offset = 0, reconcile = false) {
    if (!uuid(threadId)) throw new ConnectError("Thread not found", Code.NotFound);
    const { run, owner } = this.accounts;

    // A terminal PR can already be cached while the overview still has its previous state.
    if (reconcile && (await run((s) => s.prNewestSummaryChanged(owner, threadId))).length) {
      if ((await run((s) => s.prProject(owner, threadId))).length) await this.publish([threadId]);
    }

    return run((s) => s.prList(owner, threadId, pageSize, offset));
  }
  /** Linked pull requests shown from their last known summary refresh in the background, never in the read path. */
  refreshStale(response: github.ThreadPullRequestsResponse) {
    if (this.#refreshing) return;

    const refs = response.links
      .filter(({ stale, summary }) => {
        if (!stale || !summary) return false;

        // Optional checks can finish after a merge, when the normal PR watcher has already stopped.
        return !["closed", "merged"].includes(summary.state) || ["pending", "expected"].includes(summary.checksState);
      })
      .flatMap((link) => (link.summary?.ref?.id ? [link.summary.ref] : []))
      .slice(0, 20);

    if (!refs.length) return;
    this.#refreshing = true;
    void detachDatabaseScope(() =>
      (refs.length === 1 ? refreshLinked(this, refs[0]!) : refreshLinkedBatch(this, refs))
        .catch(backgroundFailure("Could not refresh linked pull requests"))
        .finally(() => {
          this.#refreshing = false;
        }),
    );
  }
  async link(request: github.LinkThreadPullRequestRequest) {
    const { run, owner } = this.accounts;
    await this.list(request.threadId);
    const ref = pullRequestUrl(request.url);
    const snapshot = await this.load(ref.name, ref.number, true);
    const id = snapshot.summary?.ref?.id;

    if (!id) throw new ConnectError("Pull request not found", Code.NotFound);
    await run((s) => s.prLink(owner, request.threadId, id, request.expectedRevision, "manual", snapshot));
    await run((s) => s.audit(owner, "link", id));
    await this.publish([request.threadId]);

    return this.list(request.threadId);
  }
  async linkFromAgent(threadId: string, url: string, repositories: ReadonlySet<string>) {
    const { run, owner } = this.accounts;
    const reference = pullRequestUrl(url);

    for (let attempt = 0; attempt < 2; attempt++) {
      const current = await this.list(threadId);
      const snapshot = await this.load(reference.name, reference.number, true);
      const summary = snapshot.summary;
      const id = summary?.ref?.id;

      if (!summary || !id)
        throw new ConnectError("This pull request is unavailable. Check the URL and repository access.", Code.NotFound);

      if (
        !repositories.has(summary.ref?.repositoryName.toLowerCase() ?? "") &&
        !repositories.has(snapshot.headRepositoryName.toLowerCase())
      )
        throw new ConnectError(
          "This pull request is outside this thread's workspace repositories. Link it from this thread's Pull requests panel.",
          Code.InvalidArgument,
        );

      const existing = (await run((s) => s.prLinkState(owner, threadId, id)))[0];

      if (existing?.unlinked_at)
        throw new ConnectError(
          "This pull request was previously unlinked from this thread. Link it from this thread's Pull requests panel.",
          Code.FailedPrecondition,
        );

      const upgradingBranch = existing?.source === "auto" && existing.evidence === "branch";

      if (existing && !upgradingBranch) return { summary, alreadyLinked: true, headRef: snapshot.headRef };

      try {
        const saved = await run((s) =>
          s.prLink(owner, threadId, id, current.revision, "auto", snapshot, { kind: "agent_tool" }),
        );

        if (!saved) continue;
      } catch (cause) {
        if (cause instanceof ConnectError && cause.code === Code.Aborted && attempt === 0) continue;

        throw cause;
      }

      await run((s) => s.audit(owner, "agent_link", id));
      await this.publish([threadId]);

      return { summary, alreadyLinked: Boolean(existing), headRef: snapshot.headRef };
    }

    throw new ConnectError("Pull request changed. Refresh, then retry.", Code.Aborted);
  }
  async unlink(request: github.UnlinkThreadPullRequestRequest) {
    if (!uuid(request.threadId) || !uuid(request.pullRequestId))
      throw new ConnectError("Pull request not found", Code.NotFound);
    const { run, owner } = this.accounts;
    await run((s) => s.prUnlink(owner, request.threadId, request.pullRequestId, request.expectedRevision));
    await run((s) => s.audit(owner, "unlink", request.pullRequestId));
    await this.publish([request.threadId]);

    return this.list(request.threadId);
  }
  async get(id: string, force = false, background = false) {
    if (!uuid(id)) throw new ConnectError("Pull request not found", Code.NotFound);
    const pr = await this.accounts.run((s) => s.prOwned(this.accounts.owner, id));

    return this.#read(pr.id, pr.repository_name, pr.number, force, background);
  }
  /** Watch authorization must not turn an expired cached header into an unconditional GraphQL poll. */
  async cached(name: string, number: number) {
    return (await this.cachedSummary(name, number))?.snapshot;
  }
  async cachedSummary(name: string, number: number) {
    const { mapping, row } = await this.repositories.selected(name);
    using fence = this.client.memory.capture(this.accounts.owner, row.id, { repositoryId: mapping.repository_id });
    const saved = await this.client.cached(row, `summary:${mapping.repository_id}:${number}`);

    fence.check();

    if (!saved?.payload) return;

    return {
      snapshot: fromJsonString(github.PullRequestSnapshotSchema, JSON.stringify(saved.payload)),
      version: {
        account: row.id,
        access: row.revision,
        mapping: mapping.revision,
        generation: saved.generation,
        verifiedAt: Number(saved.verified_at && new Date(saved.verified_at)),
      },
    };
  }
  async load(
    name: string,
    number: number,
    force = false,
    background = false,
    wait = false,
    prefetched?: PrefetchedSummary,
  ): Promise<github.PullRequestSnapshot> {
    return this.#read(undefined, name, number, force, background, wait, prefetched);
  }
  async #read(
    linkedPr: string | undefined,
    name: string,
    number: number,
    force = false,
    background = false,
    wait = false,
    prefetched?: PrefetchedSummary,
  ): Promise<github.PullRequestSnapshot> {
    const { run, owner } = this.accounts;

    try {
      const { mapping, row } = await this.repositories.selected(name);

      if (prefetched && (prefetched.accountId !== row.id || prefetched.revision !== BigInt(row.revision)))
        throw new ConnectError("Repository access changed. Refresh, then retry.", Code.FailedPrecondition);
      const key = `summary:${mapping.repository_id}:${number}`;
      const repoScope = { repositoryId: mapping.repository_id, repositoryName: name };
      using fence = this.client.memory.capture(owner, row.id, repoScope);
      const cached = await this.client.cached(row, key);
      fence.check();

      const finish = async (snapshot: github.PullRequestSnapshot) => {
        if (linkedPr) await this.pullRequestChanged(linkedPr);
        fence.check();

        return snapshot;
      };

      const previous = cached?.payload
        ? fromJsonString(github.PullRequestSnapshotSchema, JSON.stringify(cached.payload))
        : undefined;

      const read = {
        background,
        repoScope,
        ...(prefetched && { prefetched }),
        ttl: ["merged", "closed"].includes(previous?.summary?.state ?? "") ? 300_000 : 60_000,
        key,
        path: "/graphql",
        query: SUMMARY_QUERY,
        variables: { owner: name.split("/")[0]!, name: name.split("/")[1]!, number },
        project: async (value: Schema.JsonObject) => {
          const partial = partialSnapshot(value, previous);

          if (partial)
            return Schema.decodeUnknownSync(Schema.JsonObject)(toJson(github.PullRequestSnapshotSchema, partial));

          const snapshot = summarySnapshot(
            value,
            mapping.repository_id,
            name,
            number,
            this.accounts.http.now(),
            previous,
          );

          // SAFETY: summarySnapshot always constructs a summary and its canonical reference.
          const ref = snapshot.summary!.ref!;
          const saved = (await run((s) => s.prSave(owner, ref, pullRequestCreatedAt(value))))[0]!;
          ref.id = saved.id;
          snapshot.accountId = row.id;
          snapshot.viewerLogin = row.login;
          snapshot.accessRevision = BigInt(row.revision);

          snapshot.ciBlockingReason = await ciBlockingReason(this.accounts, row, mapping.repository_id, value);

          return Schema.decodeUnknownSync(Schema.JsonObject)(toJson(github.PullRequestSnapshotSchema, snapshot));
        },
      };

      const readSummary = async () => {
        const result = await this.client.read(row.id, read, force);
        await this.validate(name, row.id, BigInt(row.revision), BigInt(mapping.revision));
        const snapshot = fromJsonString(github.PullRequestSnapshotSchema, JSON.stringify(result.payload));
        await rememberSummary(this.accounts, row, snapshot);

        return snapshot;
      };

      if (!force && cached?.payload && (!wait || Number(new Date(cached.expires_at)) > this.accounts.http.now())) {
        await this.validate(name, row.id, BigInt(row.revision), BigInt(mapping.revision));
        fence.check();
        const snapshot = fromJsonString(github.PullRequestSnapshotSchema, JSON.stringify(cached.payload));

        if (Number(new Date(cached.expires_at)) <= this.accounts.http.now()) {
          snapshot.stale = true;
          void detachDatabaseScope(() =>
            readSummary()
              .then(async (fresh) => {
                if (linkedPr && fresh.summary?.ref?.id) await this.pullRequestChanged(fresh.summary.ref.id);
              })
              .catch(backgroundFailure("Could not revalidate the cached pull request")),
          );
        }

        return await finish(snapshot);
      }

      try {
        return await finish(await readSummary());
      } catch (cause) {
        const error = githubFailure(cause);

        if (cached?.payload && [Code.Unavailable, Code.DeadlineExceeded, Code.ResourceExhausted].includes(error.code)) {
          await this.validate(name, row.id, BigInt(row.revision), BigInt(mapping.revision));

          const current = await this.client.cached(row, key);

          fence.check();

          if (!current?.payload) throw cause;

          return await finish(
            create(github.PullRequestSnapshotSchema, {
              ...fromJsonString(github.PullRequestSnapshotSchema, JSON.stringify(current.payload)),
              stale: true,
              detail: error.rawMessage,
            }),
          );
        }

        throw cause;
      }
    } catch (cause) {
      const error = githubFailure(cause);

      // A superseded batch must leave the current refresh reason in place.
      if (prefetched && error.code === Code.FailedPrecondition) throw cause;

      await recordRefreshFailure(this, name, number, error).catch(
        backgroundFailure("Could not record the GitHub pull request refresh failure"),
      );

      throw cause;
    }
  }
  private async validate(name: string, account: string, revision: bigint, mappingRevision: bigint) {
    const { run, owner } = this.accounts;
    const current = (await run((s) => s.repositoryAccount(owner, name)))[0];
    const row = await run((s) => s.owned(owner, account));

    if (
      row.status !== "connected" ||
      BigInt(row.revision) !== revision ||
      current?.account_id !== account ||
      BigInt(current.revision) !== mappingRevision
    )
      throw new ConnectError("Repository access changed. Refresh, then reconnect if needed.", Code.FailedPrecondition);
  }
}

async function ciBlockingReason(
  accounts: GitHubAccounts,
  row: AccountRow,
  repositoryId: string,
  value: Schema.JsonObject,
) {
  const permission = viewerPermission(value).data?.repository?.viewerPermission;

  const installations =
    row.auth_kind === "device"
      ? await accounts.run((s) => s.mutationPermission(accounts.owner, row.id, repositoryId))
      : [];

  return !["ADMIN", "MAINTAIN", "WRITE"].includes(permission ?? "")
    ? "This account cannot control CI. Check repository access."
    : row.auth_kind === "device" && !installations.some((i) => i.permissions["actions"] === "write")
      ? "Actions write permission is missing. Manage repository access."
      : "";
}
