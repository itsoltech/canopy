import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { QueryCache } from "@canopy/domain/shared-query";
import { Code, ConnectError } from "@connectrpc/connect";
import type { McpConnection } from "../bots/types.ts";
import { waitForRead } from "../github/client.ts";
import { githubName } from "../github/discovery.ts";
import type { GitHubAccounts } from "../github/service.ts";
import { Invalid, NotFound } from "../store/errors.ts";
import { SettingsConflict } from "../store/settings-version.ts";
import type { ConnectorsRuntime } from "./runtime.ts";
import type { AccountRow, Credentials } from "./records.ts";
import { linearSelectionChanged } from "./thread-suggestion-access.ts";
import {
  githubSuggestionCandidates,
  linearSuggestionCandidates,
  verifyLinearSuggestionProject,
  type SuggestionCandidate,
} from "./thread-suggestion-providers.ts";

type Runtime = Pick<ConnectorsRuntime, "run">;

type ConnectLinear = (id: string) => Promise<{ row: AccountRow; server: McpConnection; value: Credentials }>;

const TTL_MS = 10 * 60_000;
const READ_TIMEOUT_MS = 5_000;

async function verifyThreadSuggestionProject(
  runtime: Runtime,
  connect: ConnectLinear,
  owner: string,
  projectId: string,
  next: ui.ThreadSuggestionSettings,
  expectedVersion: bigint,
  signal?: AbortSignal,
) {
  const timeout = AbortSignal.timeout(READ_TIMEOUT_MS);
  const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let result: Awaited<ReturnType<typeof verifyLinearSuggestionProject>>;
  let revision: string;

  try {
    deadline.throwIfAborted();

    const [current] = await waitForRead(
      runtime.run((store) => store.suggestionSettingsRow(owner, projectId)),
      deadline,
    );

    if (!current) throw new NotFound("project not found");

    if (BigInt(current.version ?? 0) !== expectedVersion)
      throw new SettingsConflict("settings changed elsewhere; reload them");

    if (!linearSelectionChanged(current.settings ?? undefined, next)) return;

    const readAccount = async () =>
      (await runtime.run((store) => store.linearSuggestionAccount(owner, projectId, next.linearAccountId)))[0];

    const account = await waitForRead(readAccount(), deadline);

    if (!account) throw new Invalid("Choose a connected Linear account with access to this project.");
    const connection = await waitForRead(connect(account.id), deadline);
    revision = String(connection.row.revision);
    const granted = async () => (await readAccount())?.revision === revision;

    result = await waitForRead(
      verifyLinearSuggestionProject(
        {
          projectId: next.linearProjectId,
          server: connection.server,
          granted,
          audit: async (tool, outcome) => {
            await runtime.run((store) => store.audit({ userId: owner, accountId: account.id }, tool, outcome));
          },
        },
        deadline,
      ),
      deadline,
    );
  } catch (cause) {
    if (signal?.aborted) throw new ConnectError("Linear project verification was cancelled.", Code.Canceled);

    if (timeout.aborted) throw new ConnectError("Linear project verification timed out.", Code.DeadlineExceeded);

    if (cause instanceof Invalid || cause instanceof NotFound || cause instanceof SettingsConflict) throw cause;

    throw new ConnectError("Could not verify the project with Linear. Try saving again.", Code.Unavailable);
  }

  if (result === "missing")
    throw new Invalid("Could not open that Linear project. Check the project UUID and account access.");

  if (result === "unconfirmed")
    throw new ConnectError(
      "Could not verify the project with Linear. Check the project UUID and account access. Try saving again.",
      Code.Unavailable,
    );

  return revision;
}

/** Use the local exact-repository intersection. Opening the composer never refreshes account catalogues. */
async function gitHubSource(github: GitHubAccounts, repository: string) {
  const { owner, run } = github;

  const [mappings, candidates] = await Promise.all([
    run((s) => s.repositoryAccount(owner, repository)),
    run((s) => s.repositoryAccess(owner, repository)),
  ]);

  const [mapping] = mappings;
  // The installation may belong to an organization. The assignee is the user who authorized the account.
  const users = candidates.filter((candidate) => candidate.account_type === "User");

  const row = mapping
    ? users.find(
        (candidate) => candidate.id === mapping.account_id && candidate.repository_id === mapping.repository_id,
      )
    : users.length === 1
      ? users[0]
      : undefined;

  if (!row) return;

  return {
    repository,
    accountId: row.id,
    repositoryId: row.repository_id,
    login: row.login,
    revision: String(row.revision),
    mappingRevision: String(mapping?.revision ?? ""),
  };
}

export class ThreadSuggestions {
  readonly #cache = new QueryCache({ idle: 48 });

  constructor(
    private readonly runtime: Runtime,
    private readonly connect: ConnectLinear,
    private readonly github: GitHubAccounts,
  ) {}

  stop() {
    this.#cache.dispose();
  }

  verify(projectId: string, next: ui.ThreadSuggestionSettings, version: bigint, signal?: AbortSignal) {
    return verifyThreadSuggestionProject(
      this.runtime,
      this.connect,
      this.github.owner,
      projectId,
      next,
      version,
      signal,
    );
  }

  async read(workspace: string, signal: AbortSignal) {
    const { runtime, connect, github } = this;
    const owner = github.owner;
    const empty = create(ui.GetNewThreadSuggestionResponseSchema);
    const placement = () => runtime.run((store) => store.suggestionPlacement(owner, workspace));

    const readScope = async () => {
      const target = await placement();
      const repository = target.settings.github ? githubName(target.git_origin) : "";
      // Without a readable native repository the other suggestion sources can still contribute.
      const native = repository ? await gitHubSource(github, repository).catch(() => undefined) : undefined;
      const { linear, settings } = target;

      const key = JSON.stringify([
        workspace,
        target.project_id,
        target.version,
        native,
        linear,
        settings.linearProjectId,
      ]);

      return { target, native, linear, key };
    };

    const scope = await readScope();
    const { target, native, linear, key } = scope;

    if (!native && !linear) return empty;

    const active = async (urls: readonly string[]) => {
      const rows = await runtime.run((s) => s.activeSuggestionIssues(owner, target.project_id, urls));

      return new Set(rows.map((row) => row.url));
    };

    const candidate = await this.#cache
      .read<SuggestionCandidate | null>(
        key,
        async (sharedSignal) => {
          const deadline = AbortSignal.any([sharedSignal, AbortSignal.timeout(READ_TIMEOUT_MS)]);
          const pending: Promise<SuggestionCandidate[]>[] = [];

          if (native) pending.push(githubSuggestionCandidates(github, native, deadline));

          if (linear) {
            pending.push(
              (async () => {
                deadline.throwIfAborted();
                const connection = await waitForRead(connect(linear.id), deadline);

                if (String(connection.row.revision) !== linear.revision) return [];

                return linearSuggestionCandidates(
                  {
                    account: linear,
                    projectId: target.settings.linearProjectId,
                    connection,
                    granted: async () => {
                      const latest = await placement();

                      return (
                        latest.linear?.id === linear.id &&
                        latest.linear.revision === linear.revision &&
                        latest.settings.linearProjectId === target.settings.linearProjectId &&
                        latest.version === target.version
                      );
                    },
                    audit: async (tool, outcome) => {
                      await runtime.run((s) =>
                        s.audit(
                          {
                            userId: owner,
                            workerId: target.worker_id,
                            accountId: linear.id,
                          },
                          tool,
                          outcome,
                        ),
                      );
                    },
                  },
                  deadline,
                );
              })(),
            );
          }

          const sources = await Promise.allSettled(pending);
          const candidates = sources.flatMap((result) => (result.status === "fulfilled" ? result.value : []));

          if (!candidates.length || (await readScope()).key !== key) return null;

          const inUse = await active(candidates.map(({ issue }) => issue.url));

          return (
            candidates.filter(({ issue }) => !inUse.has(issue.url)).sort((a, b) => a.priority - b.priority)[0] ?? null
          );
        },
        TTL_MS,
        signal,
      )
      // A suggestion is optional when its lookup times out or is unavailable.
      .catch(() => null);

    if (!candidate || signal.aborted) return empty;
    // Return a suggestion only after its current scope and availability are confirmed.
    const [current, inUse] = await Promise.all([readScope(), active([candidate.issue.url])]).catch(() => []);

    if (current?.key !== key || inUse?.has(candidate.issue.url) || signal.aborted) return empty;

    return create(ui.GetNewThreadSuggestionResponseSchema, {
      issue: candidate.issue,
      highPriority: candidate.priority <= 2,
    });
  }
}
