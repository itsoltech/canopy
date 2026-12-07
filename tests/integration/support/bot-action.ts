import { BotStore } from "../../../apps/gateway/src/bots/store.ts";
import { PLATFORM_TOOLS } from "../../../apps/gateway/src/bots/policy.ts";
import { alwaysAsk } from "../../../apps/gateway/src/bots/protected-tools.ts";
import { databaseNow } from "../../../apps/gateway/src/bots/storage.ts";
import { botPlatform } from "../../../apps/gateway/src/bots/platform.ts";
import { coreBotPlatformHost } from "../../../apps/gateway/src/core/core-bots-host.ts";
import { coreState } from "../../../apps/gateway/src/core/core-context.ts";
import type { JsonObject } from "@canopy/domain";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { ScriptedTestGateway } from "./gateway.ts";

/** A manually claimed turn keeps the scheduler from renewing the lease under test. */
export async function claimedBotAction(gw: ScriptedTestGateway, name: string, args: JsonObject) {
  const { core, runtime, userId } = gw;

  const { turn, call } = await runtime.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const store = yield* BotStore;
      const bot = Bun.randomUUIDv7();
      yield* sql`INSERT INTO bots(id,owner_user_id,client_request_id,configuration,provider,provider_instance)
      VALUES(${bot},${userId},${bot},'{}','codex','native')`;
      yield* store.enqueue(userId, bot, "Use the tool", Bun.randomUUIDv7());
      const turn = (yield* store.claim(userId))!;

      if (turn.bot_id !== bot) throw new Error("Another bot claimed the test lease");
      const spec = PLATFORM_TOOLS.find((tool) => tool.name === name)!;
      const call = yield* store.planCall(turn, Bun.randomUUIDv7(), spec, args);

      if (alwaysAsk(spec, args))
        yield* sql`INSERT INTO bot_approvals(id, bot_id, turn_id, kind, prompt, status, answered_at)
          VALUES(${call.id}, ${bot}, ${turn.id}, 'approval', 'Approved for action test', 'approved', ${databaseNow(sql)})`;

      return { turn, call };
    }),
  );

  return {
    turn,
    call,
    invoke: (lease = turn, plannedCall = call) =>
      botPlatform(coreBotPlatformHost(core, core[coreState].options), lease, plannedCall),
    receipt: () => core.bots.run((s) => s.call(turn, call.id)),
    expire: () =>
      runtime.runPromise(
        SqlClient.SqlClient.use((sql) =>
          sql`UPDATE bot_turns SET lease_until='2000-01-01T00:00:00.000000Z' WHERE id=${turn.id}`.pipe(Effect.asVoid),
        ),
      ),
  };
}

/** Fail if the independent database operation needs the worker reply to finish. Always release and drain both. */
export function heldBotReply() {
  const received = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();

  return {
    wait: () => {
      received.resolve();

      return release.promise;
    },
    during: async <A>(call: Promise<A>, check: () => Promise<void>) => {
      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;
        release.resolve();
      }, 5_000);

      try {
        await Promise.race([
          received.promise,
          call.then((result) => {
            throw new Error(`The bot action ended before its worker RPC: ${JSON.stringify(result)}`);
          }),
        ]);
        await check();

        if (timedOut) throw new Error("Independent operation blocked on the worker RPC");
      } finally {
        clearTimeout(timer);
        release.resolve();
        await call;
      }

      return call;
    },
  };
}
