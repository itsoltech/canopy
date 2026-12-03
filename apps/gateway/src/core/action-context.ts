import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { queryRpc } from "../diagnostics/query-context.ts";
import { activeAction, detachDatabaseScope, runDatabase, withActionScope } from "../database-runner.ts";
import { BotStore } from "../bots/store.ts";
import type { BotTurn, StoredCall } from "../bots/types.ts";
import type { CoreRuntime, CoreServices } from "./core.ts";
import { assertWorkerRpcAllowed, inActionTransaction, runActionTransaction } from "./action-transaction.ts";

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
  private readonly workerCalls = new Map<string, Promise<void>>();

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

  async action<A>(turn: BotTurn, call: StoredCall, perform: () => Promise<A>, owner?: string): Promise<A> {
    const after: AfterCommit[] = [];
    const parent = activeAction(this.runtime);

    const result = await runActionTransaction(() =>
      runDatabase(
        this.runtime,
        BotStore.use((bots) => bots.action(turn, call, performAction(this.runtime, after, perform), owner)),
      ),
    );

    // A replay skips perform and queues nothing. A savepoint publishes only when its parent commits.
    if (parent) parent.after.push(...after);
    else for (const notify of after) await detachDatabaseScope(notify);

    return result;
  }

  /** The worker receives only admitted calls. A concurrent delivery waits, then checks its own lease and receipt. */
  async workerAction<P, A>(
    owner: string,
    turn: BotTurn,
    call: StoredCall,
    admit: () => Promise<P>,
    perform: (plan: P, commit: (write: () => Promise<A>) => Promise<A>) => Promise<A>,
  ): Promise<A> {
    assertWorkerRpcAllowed(call.tool.name);

    while (this.workerCalls.has(call.id)) await this.workerCalls.get(call.id);
    const flight = Promise.withResolvers<void>();
    this.workerCalls.set(call.id, flight.promise);

    try {
      const admission = await this.transaction(async () => {
        const saved = await this.run(BotStore.use((bots) => bots.admitWorkerAction<A>(turn, call, owner)));

        if (saved) return saved;

        return { plan: await admit() };
      });

      if ("result" in admission) return admission.result;

      return await perform(admission.plan, (write) => this.action(turn, call, write, owner));
    } finally {
      this.workerCalls.delete(call.id);
      flight.resolve();
    }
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
