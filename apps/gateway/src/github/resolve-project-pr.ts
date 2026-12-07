import { create } from "@bufbuild/protobuf";
import { github } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { verifyConnectorProjectPr, type ProjectPrConnect } from "../connectors/project-pr-provider.ts";
import { changedModuleList } from "../module-lists/snapshot.ts";
import { connectorProjectPrSourceId, nativeProjectPrSourceId, projectPrScope } from "./project-pr-access.ts";
import { verifyNativeProjectPr } from "./project-pr-page.ts";
import type { GitHubPullRequests } from "./pull-requests.ts";
import { repositoryName } from "./repository-accounts.ts";

const missing = () => new ConnectError("Pull request not found.", Code.NotFound);

export async function resolveProjectPr(
  prs: GitHubPullRequests,
  connect: ProjectPrConnect,
  owner: string,
  request: github.ResolveProjectPullRequestRequest,
  caller: AbortSignal,
) {
  const name = repositoryName(request.repositoryName).toLowerCase();
  const number = request.number;

  if (!number || number > 2_147_483_647) throw missing();
  const signal = AbortSignal.any([caller, AbortSignal.timeout(8_000)]);
  const { run } = prs.accounts;
  const read = () => run((store) => store.projectPrTransaction(projectPrScope(store, owner, "")));
  const repo = (await read()).get(name);

  if (!repo) throw missing();
  const { native } = repo;

  if (
    native &&
    request.repositoryKey === native.repository_id &&
    request.sourceId === nativeProjectPrSourceId(owner, native)
  ) {
    const token = await prs.accounts.access.token(native.account_id);
    const currentNative = (await read()).get(name)?.native;

    if (
      !currentNative ||
      currentNative.account_revision !== String(token.row.revision) ||
      request.sourceId !== nativeProjectPrSourceId(owner, currentNative)
    )
      throw changedModuleList();
    const row = await verifyNativeProjectPr(prs, currentNative, number, signal);

    const id = await run((store) =>
      store.projectPrTransaction(
        Effect.gen(function* () {
          const current = (yield* projectPrScope(store, owner, "")).get(name)?.native;

          if (
            !current ||
            current.account_revision !== currentNative.account_revision ||
            request.sourceId !== nativeProjectPrSourceId(owner, current)
          )
            return yield* Effect.fail(changedModuleList());

          if (signal.aborted)
            return yield* Effect.fail(new ConnectError("Opening the pull request was cancelled.", Code.Canceled));

          const [saved] = yield* store.prSave(
            owner,
            create(github.PullRequestRefSchema, {
              repositoryName: row.repositoryName,
              repositoryId: native.repository_id,
              number,
              nodeId: row.nodeId,
            }),
            row.createdAt,
          );

          if (!saved) return yield* Effect.fail(missing());

          return saved.id;
        }),
      ),
    );

    caller.throwIfAborted();

    return create(github.ResolveProjectPullRequestResponseSchema, {
      destination: { case: "pullRequestId", value: id },
    });
  }

  const account = repo.connectors.find((grant) => request.sourceId === connectorProjectPrSourceId(owner, name, grant));

  if (request.repositoryKey !== name) {
    if (native?.repository_id === request.repositoryKey) throw changedModuleList();

    throw missing();
  }

  if (!account) throw changedModuleList();

  const url = await verifyConnectorProjectPr(
    connect,
    { owner, id: account.id, revision: account.revision, repository: name },
    number,
    signal,
  );

  const updated = (await read()).get(name);

  if (!updated?.connectors.some((grant) => grant.id === account.id && grant.revision === account.revision))
    throw changedModuleList();
  signal.throwIfAborted();

  return create(github.ResolveProjectPullRequestResponseSchema, { destination: { case: "externalUrl", value: url } });
}
