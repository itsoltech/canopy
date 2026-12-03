import type { Database } from "bun:sqlite";
import { type Effect, Schema } from "effect";
import type { JournalError } from "./journal.ts";
import { legacyProviderFields } from "./provider-state-schema.ts";
import { fieldStorage } from "./provider-state-storage.ts";

type Stored = string | number;

type Scope = readonly string[];

type ScopeIds<S extends Scope> = { readonly [I in keyof S]: string };

export interface ProviderStateKey<A, S extends Scope = Scope> {
  readonly provider: string;
  readonly key: string;
  readonly codec: Schema.Codec<A, Stored>;
  /** Ordered scope dimensions. A threadId dimension attaches generic rows to that thread's cleanup. */
  readonly scope?: S;
  readonly clearOnTransfer?: boolean;
}

export function providerState(db: Database, attempt: <A>(op: string, f: () => A) => Effect.Effect<A, JournalError>) {
  const generic = fieldStorage(db, { table: "provider_state", columns: ["provider", "key", "scope"], value: "value" }, [
    "thread_id",
    "clear_on_transfer",
  ]);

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

  const slot = <A, S extends Scope>(fieldKey: ProviderStateKey<A, S>, scope: ScopeIds<S>) => {
    const { provider, key } = fieldKey;
    const field = legacy.get(JSON.stringify([provider, key]));
    const arity = field?.arity ?? fieldKey.scope?.length;

    if (arity !== undefined && scope.length !== arity)
      throw new Error(`Invalid scope for ${provider}/${key}: expected ${arity} elements, received ${scope.length}.`);

    if (field) return { storage: field.storage, ids: scope, metadata: [] };
    const position = fieldKey.scope?.indexOf("threadId") ?? -1;
    const thread = scope[position] ?? null;

    if (fieldKey.clearOnTransfer && thread === null)
      throw new Error(`Missing threadId dimension for ${provider}/${key}.`);

    return {
      storage: generic,
      ids: [provider, key, JSON.stringify(scope)],
      metadata: [thread, Number(Boolean(fieldKey.clearOnTransfer))],
    };
  };

  const bind = db.transaction(<A, S extends Scope>(key: ProviderStateKey<A, S>, scope: ScopeIds<S>, value: A) => {
    const { storage, ids, metadata } = slot(key, scope);
    storage.write(ids, Schema.encodeSync(key.codec)(value), metadata, true);

    return Schema.decodeSync(key.codec)(storage.read(ids)!);
  });

  return {
    get: <A, const S extends Scope>(key: ProviderStateKey<A, S>, scope: ScopeIds<NoInfer<S>>) =>
      attempt("getProviderState", () => {
        const { storage, ids } = slot(key, scope);
        const value = storage.read(ids);

        return value === undefined ? undefined : Schema.decodeSync(key.codec)(value);
      }),
    set: <A, const S extends Scope>(key: ProviderStateKey<A, S>, scope: ScopeIds<NoInfer<S>>, value: NoInfer<A>) =>
      attempt("setProviderState", () => {
        const { storage, ids, metadata } = slot(key, scope);
        storage.write(ids, Schema.encodeSync(key.codec)(value), metadata);
      }),
    /** Returns the first committed value for this slot, even on a competing admission. */
    bind: <A, const S extends Scope>(key: ProviderStateKey<A, S>, scope: ScopeIds<NoInfer<S>>, value: NoInfer<A>) =>
      attempt("bindProviderState", () => bind(key, scope, value)),
    remove: <A, const S extends Scope>(
      key: ProviderStateKey<A, S>,
      scope: ScopeIds<NoInfer<S>>,
      expected?: NoInfer<A>,
    ) =>
      attempt("removeProviderState", () => {
        const { storage, ids } = slot(key, scope);
        storage.remove(ids, expected === undefined ? undefined : Schema.encodeSync(key.codec)(expected));
      }),
    hasValue: <A>({ provider, key, codec }: ProviderStateKey<A>, value: NoInfer<A>) =>
      attempt("hasProviderStateValue", () => {
        const stored = Schema.encodeSync(codec)(value);
        const field = legacy.get(JSON.stringify([provider, key]));

        return Boolean(field ? field.contains.get(stored) : hasValue.get(provider, key, stored));
      }),
  };
}
