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
import { uuid } from "./records.ts";
import { refreshLinked, refreshReason, rememberSummary } from "./last-known.ts";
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
  constructor(
    readonly accounts: GitHubAccounts,
    readonly publish: (ids: readonly string[]) => Promise<void>,
  ) {
    this.client = new GitHubClient(accounts.access);
    this.repositories = new GitHubRepositoryAccounts(accounts, this.client, (repo) => {
      this.client.memory.clear();

      return this.changed(repo);
    });
  }
  async changed(repo?: string) {
    const { run, owner } = this.accounts;
    const ids = (await run((s) => s.prThreads(owner, repo))).map((r) => r.id);

    for (const id of ids) await run((s) => s.prProject(owner, id));
    await this.publish(ids);
  }
  async pullRequestChanged(pr: string) {
    const { run, owner } = this.accounts;
    const links = await run((s) => s.prLinkedThreads(owner, pr));
    const ids: string[] = [];

    try {
      for (const { id } of links) {
        const updated = await run((s) => s.prProject(owner, id, pr));

        if (updated.length) ids.push(id);
      }
    } finally {
      if (ids.length) await this.publish(ids);
    }

    return ids;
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

      if (existing) return { summary, alreadyLinked: true, headRef: snapshot.headRef };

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

      return { summary, alreadyLinked: false, headRef: snapshot.headRef };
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
    const snapshot = await this.#read("get", pr.repository_name, pr.number, force, background);
    await this.pullRequestChanged(pr.id);

    return snapshot;
  }
  /** Watch authorization must not turn an expired cached header into an unconditional GraphQL poll. */
  async cached(name: string, number: number) {
    const { mapping, row } = await this.repositories.selected(name);
    const saved = await this.client.cached(row, `summary:${mapping.repository_id}:${number}`);

    return saved?.payload ? fromJsonString(github.PullRequestSnapshotSchema, JSON.stringify(saved.payload)) : undefined;
  }
  async load(
    name: string,
    number: number,
    force = false,
    background = false,
    wait = false,
    prefetched?: PrefetchedSummary,
  ): Promise<github.PullRequestSnapshot> {
    return this.#read("load", name, number, force, background, wait, prefetched);
  }
  async #read(
    source: "get" | "load",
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
      const cached = await this.client.cached(row, key);

      const previous = cached?.payload
        ? fromJsonString(github.PullRequestSnapshotSchema, JSON.stringify(cached.payload))
        : undefined;

      const read = {
        background,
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

          const permission = viewerPermission(value).data?.repository?.viewerPermission;

          const installations =
            row.auth_kind === "device"
              ? await run((s) => s.mutationPermission(owner, row.id, mapping.repository_id))
              : [];

          snapshot.ciBlockingReason = !["ADMIN", "MAINTAIN", "WRITE"].includes(permission ?? "")
            ? "This account cannot control CI. Check repository access."
            : row.auth_kind === "device" && !installations.some((i) => i.permissions["actions"] === "write")
              ? "Actions write permission is missing. Manage repository access."
              : "";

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
        const snapshot = fromJsonString(github.PullRequestSnapshotSchema, JSON.stringify(cached.payload));

        if (Number(new Date(cached.expires_at)) <= this.accounts.http.now()) {
          snapshot.stale = true;
          void detachDatabaseScope(() =>
            readSummary()
              .then(async (fresh) => {
                if (source === "get" && fresh.summary?.ref?.id) await this.pullRequestChanged(fresh.summary.ref.id);
              })
              .catch(backgroundFailure("Could not revalidate the cached pull request")),
          );
        }

        return snapshot;
      }

      try {
        return await readSummary();
      } catch (cause) {
        const error = githubFailure(cause);

        if (error.code === Code.PermissionDenied) {
          this.client.memory.clear();
          await run((s) => s.cacheInvalidate(owner, row.id));
        }

        if (cached?.payload && [Code.Unavailable, Code.ResourceExhausted].includes(error.code)) {
          await this.validate(name, row.id, BigInt(row.revision), BigInt(mapping.revision));

          return create(github.PullRequestSnapshotSchema, {
            ...fromJsonString(github.PullRequestSnapshotSchema, JSON.stringify(cached.payload)),
            stale: true,
            detail: error.rawMessage,
          });
        }

        throw cause;
      }
    } catch (cause) {
      const error = githubFailure(cause);

      // A superseded batch must leave the current refresh reason in place.
      if (prefetched && error.code === Code.FailedPrecondition) throw cause;

      await run((s) =>
        s.prRefreshFailed(owner, name, number, refreshReason(name, error), error.code === Code.PermissionDenied),
      ).catch((cause: unknown) => {
        backgroundFailure("Could not record the GitHub pull request refresh failure")(cause);

        return [];
      });

      if ([Code.PermissionDenied, Code.FailedPrecondition].includes(error.code)) {
        this.client.memory.clear();
        await this.changed();
      }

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
