import { createHmac } from "node:crypto";
import { create } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import { contextData, envelopeHeader, openV2, sealV2 } from "@canopy/db/secrets";
import { Effect, Schema } from "effect";
import type { SqlClient } from "effect/sql";
import { Invalid } from "../store/errors.ts";
import { jsonRows } from "./storage.ts";
import { entryInput, plausibleOrigin, profileFields } from "./vault-input.ts";

export type VaultDb = SqlClient.SqlClient;

interface Entry {
  id: string;
  name: string;
  origin: string;
  kind: string;
  fields: string[];
}

interface Grant {
  id: string;
  bot_id: string;
  bot_name: string;
  browser_worker_id: string;
  entry_id: string;
  operation: string;
  fields: string[];
  origin: string;
}

const keyId = "personal-vault-v1";
export const vaultKey = (root: Buffer) => createHmac("sha256", root).update("canopy/personal-vault/v1").digest();

function binding(owner: string, id: string, origin: string, kind: string, fields: string[]) {
  return {
    table: "personal_vault_entries",
    column: "ciphertext",
    ownerUserId: owner,
    rowId: [id, origin, kind, ...fields],
  };
}

export function entries(sql: VaultDb, owner: string) {
  return sql<Entry>`SELECT id,origin,name,kind,fields FROM personal_vault_entries WHERE owner_user_id=${owner} ORDER BY created_at DESC,id`.pipe(
    jsonRows(sql, "fields"),
    Effect.map((rows) => rows.map((row) => create(bots.VaultEntrySchema, row))),
  );
}

export function grants(sql: VaultDb, owner: string, botId?: string, scope?: string) {
  return sql<Grant>`SELECT g.id,g.bot_id,b.configuration->>'name' AS bot_name,g.entry_id,g.operation,g.fields,e.origin,
    coalesce(r.details->>'browserWorkerId','') AS browser_worker_id
    FROM personal_vault_grants g JOIN personal_vault_entries e ON e.id=g.entry_id AND e.owner_user_id=g.owner_user_id
    LEFT JOIN personal_vault_requests r ON r.id=g.id AND r.owner_user_id=g.owner_user_id AND r.bot_id=g.bot_id AND r.status='granted' AND r.operation=g.operation AND r.fields=g.fields AND r.operation IN ('login','billing','shipping') AND r.origin=e.origin
    JOIN bots b ON b.id=g.bot_id AND b.owner_user_id=g.owner_user_id
    WHERE g.owner_user_id=${owner} AND b.deleted_at IS NULL AND b.moved_to IS NULL
      ${botId ? sql`AND g.bot_id=${botId}` : sql``} ${scope === undefined ? sql`` : sql`AND g.id=${scope}`} ORDER BY g.created_at DESC,g.id`.pipe(
    jsonRows(sql, "fields"),
  );
}

export function saveEntry(sql: VaultDb, key: Buffer, owner: string, input: bots.UpdatePersonalVaultRequest) {
  return Effect.gen(function* () {
    const { name, origin, fields, operation } = yield* Effect.try({
      try: () => entryInput(input),
      catch: (cause) => (cause instanceof Invalid ? cause : new Invalid("Check the vault fields and try again.")),
    });

    const id = Bun.randomUUIDv7();
    const encrypted = sealV2(keyId, key, JSON.stringify(input.values), binding(owner, id, origin, operation, fields));

    const existing = yield* sql`SELECT 1 FROM personal_vault_entries WHERE owner_user_id=${owner} AND origin=${origin}
      AND name=${name} AND kind=${operation}`;

    if (existing.length) return yield* Effect.fail(new Invalid("Choose another entry name for this site."));
    yield* sql`INSERT INTO personal_vault_entries(id,owner_user_id,origin,name,kind,fields,ciphertext)
      VALUES(${id},${owner},${origin},${name},${operation},${JSON.stringify(fields)},${encrypted})`;

    return id;
  });
}

const parseAnalytics = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ site_id: Schema.String, api_key: Schema.String })),
);

// Only the fixed stats adapter may use these fields. No general-purpose decrypt or model-facing reader.
export function analyticsValues(sql: VaultDb, key: Buffer, owner: string, botId: string, grantId: string) {
  const fields = ["api_key", "site_id"];

  return Effect.gen(function* () {
    const [row] = yield* sql<{
      id: string;
      ciphertext: Uint8Array;
    }>`SELECT e.id,e.ciphertext FROM personal_vault_grants g
      JOIN personal_vault_entries e ON e.id=g.entry_id AND e.owner_user_id=g.owner_user_id
      WHERE g.owner_user_id=${owner} AND g.bot_id=${botId} AND g.id=${grantId}
        AND g.operation='plausible' AND e.kind='plausible' AND e.origin=${plausibleOrigin}
        AND g.fields=${JSON.stringify(fields)} AND g.fields=e.fields`;

    if (!row) return yield* Effect.fail(new Invalid("Check this bot's Plausible access in the vault."));

    return yield* Effect.try({
      try: () => {
        const bytes = Buffer.from(row.ciphertext);
        const header = envelopeHeader(bytes);

        if (header?.keyId !== keyId) throw new Invalid("Check the vault entry.");
        const data = contextData(binding(owner, row.id, plausibleOrigin, "plausible", fields));

        return parseAnalytics(openV2(key, header, bytes, data));
      },
      catch: () => new Invalid("Check this bot's Plausible access in the vault."),
    });
  });
}

const parseLogin = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      username: Schema.String,
      password: Schema.String,
    }),
  ),
);

export function loginValues(sql: VaultDb, key: Buffer, owner: string, bot: string, id: string, origin: string) {
  const fields = ["password", "username"];

  return Effect.gen(function* () {
    const [row] = yield* sql<{
      id: string;
      ciphertext: Uint8Array;
    }>`SELECT e.id,e.ciphertext FROM personal_vault_grants g
 JOIN personal_vault_entries e ON e.id=g.entry_id AND e.owner_user_id=g.owner_user_id
 WHERE g.owner_user_id=${owner} AND g.bot_id=${bot} AND g.id=${id}
 AND g.operation='login' AND e.kind='login' AND e.origin=${origin}
 AND g.fields=${JSON.stringify(fields)} AND g.fields=e.fields`;

    const error = () => new Invalid("Check this bot's login access in the vault.");

    if (!row) return yield* Effect.fail(error());

    return yield* Effect.try({
      try: () => {
        const bytes = Buffer.from(row.ciphertext);
        const header = envelopeHeader(bytes);

        if (header?.keyId !== keyId) throw error();

        const values = parseLogin(
          openV2(key, header, bytes, contextData(binding(owner, row.id, origin, "login", fields))),
        );

        return JSON.stringify({ name: id, ...values, websites: [origin], hide_username: true });
      },
      catch: error,
    });
  });
}

const parseProfile = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)));

export function profileValues(sql: VaultDb, key: Buffer, owner: string, bot: string, id: string, origin: string) {
  return Effect.gen(function* () {
    const [row] = yield* sql<{
      id: string;
      operation: string;
      fields: string[];
      allowed: string[];
      ciphertext: Uint8Array;
    }>`SELECT e.id,e.kind AS operation,e.fields,g.fields AS allowed,e.ciphertext
    FROM personal_vault_grants g JOIN personal_vault_entries e ON e.id=g.entry_id AND e.owner_user_id=g.owner_user_id
    WHERE g.owner_user_id=${owner} AND g.bot_id=${bot} AND g.id=${id}
    AND g.operation IN ('shipping','billing') AND e.kind=g.operation AND e.origin=${origin}`.pipe(
      jsonRows(sql, "fields", "allowed"),
    );

    const error = () => new Invalid("Check this bot's form access in the vault.");

    if (!row || !row.allowed.length) return yield* Effect.fail(error());

    return yield* Effect.try({
      try: () => {
        const bytes = Buffer.from(row.ciphertext);
        const header = envelopeHeader(bytes);

        if (header?.keyId !== keyId) throw error();
        const scope = binding(owner, row.id, origin, row.operation, row.fields);
        const full = parseProfile(openV2(key, header, bytes, contextData(scope)));
        const values: Record<string, string> = {};

        for (const field of row.allowed) {
          const value = full[field];

          if (!profileFields.includes(field) || !row.fields.includes(field) || !value?.trim()) throw error();
          values[field] = value;
        }

        return JSON.stringify({ name: id, origin, operation: row.operation, values });
      },
      catch: error,
    });
  });
}
