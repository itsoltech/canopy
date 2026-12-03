import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { queryRpc } from "../diagnostics/query-context.ts";
import { activeAction, detachDatabaseScope, runDatabase, withActionScope } from "../database-runner.ts";
import { BotStore } from "../bots/store.ts";
import type { BotTurn, StoredCall } from "../bots/types.ts";
import type { CoreRuntime, CoreServices } from "./core.ts";
import { inActionTransaction, runActionTransaction } from "./action-transaction.ts";

type AfterCommit = () => void | Promise<void>;

/** SqlClient's transaction connection is in the Effect context. Pass it to async gateway methods. */
function performAction<A>(runtime: CoreRuntime, after: AfterCommit[], perform: () => Promise<A>) {
  return Effect.flatMap(Effect.context<CoreServices>(), (context) =>
    Effect.tryPromise({
      try: () => withActionScope(runtime, { run: Effect.runPromiseWith(context), after, open: true }, perform),
      catch: (error) => error,
    }),
  );
}

export class ActionContext {
  constructor(readonly runtime: CoreRuntime) {}

  run<A, E>(effect: Effect.Effect<A, E, CoreServices>, options?: Effect.RunOptions): Promise<A> {
    return runDatabase(this.runtime, queryRpc(effect), options);
  }

  defer(action: AfterCommit): boolean {
    const scope = activeAction(this.runtime);

    if (!scope) return false;
    scope.after.push(action);

    return true;
  }

  // Bot file RPC, workspace validation and worktree preparation still run under the bot lease.
  // Its RPC fence needs admission/replay before dispatch and a separate result commit.
  async action<A>(turn: BotTurn, call: StoredCall, perform: () => Promise<A>): Promise<A> {
    const after: AfterCommit[] = [];
    const parent = activeAction(this.runtime);

    const result = await runDatabase(
      this.runtime,
      BotStore.use((bots) => bots.action(turn, call, performAction(this.runtime, after, perform))),
    );

    // A replay skips perform and queues nothing. A savepoint publishes only when its parent commits.
    if (parent) parent.after.push(...after);
    else for (const notify of after) await detachDatabaseScope(notify);

    return result;
  }

  inTransaction(): boolean {
    return inActionTransaction();
  }

  async transaction<A>(perform: () => Promise<A>): Promise<A> {
    if (activeAction(this.runtime)) return this.inTransaction() ? perform() : runActionTransaction(perform);
    const after: AfterCommit[] = [];

    const result = await runActionTransaction(() =>
      this.runtime.runPromise(
        SqlClient.SqlClient.use((sql) => sql.withTransaction(performAction(this.runtime, after, perform))),
      ),
    );

    for (const notify of after) await detachDatabaseScope(notify);

    return result;
  }
}
