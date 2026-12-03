import type { Database } from "bun:sqlite";
import { type Effect, Schema } from "effect";
import type { JournalError } from "./journal.ts";
import { legacyProviderFields } from "./provider-state-schema.ts";
import { fieldStorage } from "./provider-state-storage.ts";

type Stored = string | number;

export interface ProviderStateKey<A> {
  readonly provider: string;
  readonly key: string;
  readonly codec: Schema.Codec<A, Stored>;
}

export function providerState(db: Database, attempt: <A>(op: string, f: () => A) => Effect.Effect<A, JournalError>) {
  const generic = fieldStorage(db, { table: "provider_state", columns: ["provider", "key", "scope"], value: "value" });

  const legacy = new Map(
    legacyProviderFields.map(({ provider, key, ...layout }) => [
      JSON.stringify([provider, key]),
      {
        storage: fieldStorage(db, layout),
        arity: layout.columns.length,
        contains: db.query(`SELECT 1 FROM ${layout.table} WHERE ${layout.value ?? "1"}=? LIMIT 1`),
      },
    ]),
  );

  const hasValue = db.query("SELECT 1 FROM provider_state WHERE provider=? AND key=? AND value=? LIMIT 1");

  const slot = (provider: string, key: string, scope: readonly string[]) => {
    const field = legacy.get(JSON.stringify([provider, key]));

    if (field && field.arity === scope.length) return { storage: field.storage, ids: scope };

    return { storage: generic, ids: [provider, key, JSON.stringify(scope)] };
  };

  return {
    get: <A>({ provider, key, codec }: ProviderStateKey<A>, scope: readonly string[]) =>
      attempt("getProviderState", () => {
        const { storage, ids } = slot(provider, key, scope);
        const value = storage.read(ids);

        return value === undefined ? undefined : Schema.decodeSync(codec)(value);
      }),
    set: <A>({ provider, key, codec }: ProviderStateKey<A>, scope: readonly string[], value: NoInfer<A>) =>
      attempt("setProviderState", () => {
        const { storage, ids } = slot(provider, key, scope);
        storage.write(ids, Schema.encodeSync(codec)(value));
      }),
    /** Returns the first committed value for this slot, even on a competing admission. */
    bind: <A>({ provider, key, codec }: ProviderStateKey<A>, scope: readonly string[], value: NoInfer<A>) =>
      attempt(
        "bindProviderState",
        db.transaction(() => {
          const { storage, ids } = slot(provider, key, scope);
          storage.write(ids, Schema.encodeSync(codec)(value), true);

          return Schema.decodeSync(codec)(storage.read(ids)!);
        }),
      ),
    remove: <A>({ provider, key, codec }: ProviderStateKey<A>, scope: readonly string[], expected?: NoInfer<A>) =>
      attempt("removeProviderState", () => {
        const { storage, ids } = slot(provider, key, scope);
        storage.remove(ids, expected === undefined ? undefined : Schema.encodeSync(codec)(expected));
      }),
    hasValue: <A>({ provider, key, codec }: ProviderStateKey<A>, value: NoInfer<A>) =>
      attempt("hasProviderStateValue", () => {
        const stored = Schema.encodeSync(codec)(value);
        const field = legacy.get(JSON.stringify([provider, key]));

        return Boolean(field?.contains.get(stored) || hasValue.get(provider, key, stored));
      }),
  };
}
