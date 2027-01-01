import { Database } from "bun:sqlite";
import { basename } from "node:path";

export function fixtureIdentity(database: string, pair: number, attempt: number, slotOn: boolean, enabled: boolean) {
  using db = new Database(database, { readonly: true });

  const counts = db
    .query(
      process.env["CANOPY_BENCH_SOURCE_ROOT"]
        ? "SELECT (SELECT count(*) FROM threads),(SELECT count(*) FROM turns),(SELECT count(*) FROM thread_items),0"
        : "SELECT (SELECT count(*) FROM threads),(SELECT count(*) FROM turns),(SELECT count(*) FROM thread_items),(SELECT count(*) FROM diagnostics_rollups)",
    )
    .values()[0];

  console.info(
    JSON.stringify({
      phase: "fixture_identity",
      series: pair,
      attempt,
      slotOn,
      diagnosticsEnabled: enabled,
      database: basename(database),
      driverPid: process.pid,
      stateDir: process.env["CANOPY_BENCH_STATE_DIR"],
      counts,
    }),
  );
}
