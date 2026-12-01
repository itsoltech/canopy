import type { GatewayCoreOptions } from "../core/core.ts";
import { DiagnosticsStore } from "./store.ts";

export class WorkerCatalog {
  values: readonly { id: string; name: string; supported: boolean; measured: boolean }[] = [];
  limited = false;
  #at = 0;
  #loading = false;
  constructor(readonly options: GatewayCoreOptions) {}

  async refresh() {
    if (this.#loading || Date.now() - this.#at < 30_000) return;
    this.#loading = true;

    try {
      const values = await new DiagnosticsStore(this.options.runtime, this.options.userId, "local").query<{
        id: string;
        name: string;
        diagnostics: string | number | boolean | null;
        measured: string | number | boolean | null;
      }>(
        `SELECT id,name,capabilities->>'diagnosticsV1' AS diagnostics,
         capabilities->>'workerDiagnosticsV1' AS measured FROM workers
         WHERE owner_user_id=$1 AND archived_at IS NULL AND revoked_at IS NULL ORDER BY name LIMIT 257`,
        [this.options.userId],
      );

      this.limited = values.length > 256;
      this.values = values
        .slice(0, 256)
        .map((row) => ({ id: row.id, name: row.name, supported: flag(row.diagnostics), measured: flag(row.measured) }));
      this.#at = Date.now();
    } catch {
      /* Keep the last owner-scoped catalog during a database outage. */
    } finally {
      this.#loading = false;
    }
  }
}

function flag(value: string | number | boolean | null) {
  return value === 1 || value === true || value === "true";
}
