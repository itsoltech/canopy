import { poolGitStore } from "./pool-git.ts";
import { poolCredentialsStore } from "./pool-credentials.ts";
import { Context, Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { threadLifecycle, type ThreadLifecycle } from "./thread-lifecycle.ts";
import { threadSecretsStore, type ThreadSecretsStore } from "./thread-secrets.ts";
import { projectSecretsStore } from "./project-secrets.ts";
import { projectSecretLeasesStore } from "./project-secret-leases.ts";
import { projectLoginLeasesStore } from "./project-login-leases.ts";
import { SecretsKeyRing } from "./secrets-key-ring.ts";
import { workerStore, type WorkerStore } from "./workers-store.ts";
import { workerConfigStore, type WorkerConfigStore } from "./worker-config-store.ts";
import { projectStore, type ProjectStore } from "./projects-store.ts";
import { threadStore, type ThreadStore } from "./threads-store.ts";
import { threadCreation } from "./thread-create.ts";
import { turnStore, type TurnStore } from "./turns-store.ts";
import { threadSnapshot, type ThreadSnapshotStore } from "./thread-snapshot.ts";
import { outboxStore, type OutboxStore } from "./outbox.ts";
import { interactionStore, type InteractionStore } from "./interactions-store.ts";
import { worktreeStore, type WorktreeStore } from "./worktrees.ts";
import { worktreeLifecycleStore } from "./worktree-lifecycle.ts";
import { workspaceCopyStore } from "./workspace-copy.ts";
import { queryMethods } from "../diagnostics/query-context.ts";
import { rewindStore, type RewindStore } from "./rewinds.ts";
import { threadSnoozeStore } from "./thread-snooze.ts";
import { StoreHooks } from "./hooks.ts";

/**
 * Gateway data access through Effect SQL. One service, grouped by concern. SQLite is the default
 * database; queries that differ by dialect branch on `isSqlite`. The PostgreSQL branches cast uuid
 * parameters explicitly because the driver sends strings as text.
 */

export { Invalid, NotFound } from "./errors.ts";

export type { InteractionResponse, InteractionRow, OutboxRow, ThreadRow, TurnRow } from "./rows.ts";

export {
  permissionModeName,
  permissionModeOf,
  toInteraction,
  toUiSender,
  toUiThread,
  toUiTurn,
  type SenderColumns,
} from "./ui-mappers.ts";

export class GatewayStore extends Context.Service<
  GatewayStore,
  ThreadSecretsStore &
    ReturnType<typeof projectSecretsStore> &
    ReturnType<typeof projectSecretLeasesStore> &
    ReturnType<typeof projectLoginLeasesStore> &
    ReturnType<typeof poolCredentialsStore> &
    ReturnType<typeof poolGitStore> &
    WorkerStore &
    WorkerConfigStore &
    ProjectStore &
    ThreadStore &
    TurnStore &
    ThreadSnapshotStore &
    OutboxStore &
    InteractionStore &
    WorktreeStore &
    ReturnType<typeof worktreeLifecycleStore> &
    ThreadLifecycle &
    ReturnType<typeof threadSnoozeStore> &
    ReturnType<typeof workspaceCopyStore> &
    RewindStore
>()("canopy/gateway/GatewayStore") {
  /** A bare key is CANOPY_SECRETS_KEY alone; ring-sealed columns use the whole ring, the rest its root key. */
  static readonly layer = (keys: Buffer | SecretsKeyRing) =>
    Layer.effect(
      GatewayStore,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const hooks = yield* StoreHooks;
        const ring = SecretsKeyRing.from(keys);
        const secretsKey = ring.root;

        const store: GatewayStore["Service"] = {
          ...queryMethods("secrets.store", threadSecretsStore(sql, secretsKey)),
          ...queryMethods("secrets.store", projectSecretsStore(sql, ring)),
          ...queryMethods("secrets.store", projectSecretLeasesStore(sql, ring)),
          ...queryMethods("secrets.store", projectLoginLeasesStore(sql)),
          ...queryMethods(
            "threads.lifecycle",
            threadLifecycle(sql, hooks, (input) => store.enqueueCommand(input)),
          ),
          ...queryMethods("secrets.store", poolCredentialsStore(sql, secretsKey)),
          ...queryMethods("secrets.store", poolGitStore(sql, secretsKey)),
          ...queryMethods("workers.store", workerStore(sql)),
          ...queryMethods("settings.store", workerConfigStore(sql, secretsKey)),
          ...queryMethods("projects.store", projectStore(sql, hooks.config)),
          ...queryMethods(
            "threads.create",
            threadCreation(sql, () => store),
          ),
          ...queryMethods("threads.metadata", threadStore(sql)),
          ...queryMethods("threads.lifecycle", threadSnoozeStore(sql)),
          ...queryMethods("turns.store", turnStore(sql)),
          ...queryMethods(
            "events.history",
            threadSnapshot(sql, () => store),
          ),
          ...queryMethods("commands.write", outboxStore(sql, hooks.admitBotCommand)),
          ...queryMethods(
            "threads.lifecycle",
            rewindStore(sql, () => store),
          ),
          ...queryMethods("interactions.store", interactionStore(sql)),
          ...queryMethods("worktrees.store", worktreeStore(sql, hooks.config)),
          ...queryMethods("worktrees.store", worktreeLifecycleStore(sql)),
          ...queryMethods("worktrees.store", workspaceCopyStore(sql)),
        };

        return GatewayStore.of(store);
      }),
    );
}
