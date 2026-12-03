import { Effect } from "effect";
import type { Database } from "@canopy/consolidation/catalog";

/** Keep an online target's WAL read snapshot while reviewing the projection in TEMP.
 * Closing the reservation rolls back the transaction and discards every staging write.
 * Apply takes the lifecycle lock and repeats the review in its own writer transaction. */
export function sqliteReviewSnapshot<A, E, R>(sql: Database, review: Effect.Effect<A, E, R>) {
  return Effect.scoped(
    Effect.gen(function* () {
      const connection = yield* sql.reserve;
      yield* connection.executeUnprepared("BEGIN DEFERRED", [], undefined);

      return yield* review.pipe(Effect.provideService(sql.transactionService, [connection, 0]));
    }),
  );
}
