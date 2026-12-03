import { Effect, type ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { runDatabase } from "../database-runner.ts";
import { queryRpc } from "../diagnostics/query-context.ts";
import {
  approveAuthorization,
  continueAuthorization,
  createAuthorization,
  getPendingAuthorization,
  listPendingAuthorizations,
  rejectAuthorization,
  type AuthorizationContinuation,
  type AuthorizationRequest,
} from "./store-authorizations.ts";
import { getClient, readSettings, registerClient, writeSettings, type Registration } from "./store-clients.ts";
import { activeIssuer } from "./store-records.ts";
import {
  exchangeCode,
  listGrants,
  refreshTokens,
  revokeGrant,
  revokeToken,
  verifyAccessToken,
  type AccessRequest,
  type CodeExchange,
  type GrantRevocation,
  type RefreshRequest,
  type TokenRevocation,
} from "./store-tokens.ts";
import type {
  AuthorizationScope,
  ClientScope,
  Database,
  ExternalMcpSettings,
  OwnerIssuer,
  TimedScope,
} from "./store-records.ts";

export type {
  ExternalMcpAuthorization,
  ExternalMcpClient,
  ExternalMcpGrant,
  ExternalMcpSettings,
  ExternalMcpTokens,
} from "./store-records.ts";

export type ExternalMcpStore = ReturnType<typeof createExternalMcpStore>;

/** Callers construct the store only on the gateway's SQLite runtime. */
export function createExternalMcpStore(runtime: Pick<ManagedRuntime.ManagedRuntime<Database, unknown>, "runPromise">) {
  function read<A, E>(work: (sql: Database) => Effect.Effect<A, E>) {
    return runDatabase(runtime, Effect.flatMap(SqlClient.SqlClient, work).pipe(queryRpc));
  }

  function write<A, E>(work: (sql: Database) => Effect.Effect<A, E>) {
    return read((sql) => sql.withTransaction(work(sql)));
  }

  function writeEnabled<A, E>(input: OwnerIssuer, work: (sql: Database) => Effect.Effect<A, E>, unavailable: A) {
    return write((sql) =>
      Effect.gen(function* () {
        const current = yield* sql`SELECT 1 WHERE ${activeIssuer(sql, input)}`;

        return current.length ? yield* work(sql) : unavailable;
      }),
    );
  }

  return {
    loadSettings: (ownerId: string) => read((sql) => readSettings(sql, ownerId)),
    saveSettings: (ownerId: string, settings: ExternalMcpSettings) =>
      write((sql) => writeSettings(sql, ownerId, settings)),
    registerClient: (input: Registration) => writeEnabled(input, (sql) => registerClient(sql, input), null),
    getClient: (input: ClientScope) => read((sql) => getClient(sql, input)),
    createAuthorization: (input: AuthorizationRequest) =>
      writeEnabled(input, (sql) => createAuthorization(sql, input), null),
    getPendingAuthorization: (input: AuthorizationScope) => read((sql) => getPendingAuthorization(sql, input)),
    listPendingAuthorizations: (input: TimedScope) => read((sql) => listPendingAuthorizations(sql, input)),
    approveAuthorization: (input: AuthorizationScope) =>
      writeEnabled(input, (sql) => approveAuthorization(sql, input), null),
    rejectAuthorization: (input: AuthorizationScope) => write((sql) => rejectAuthorization(sql, input)),
    continueAuthorization: (input: AuthorizationContinuation) =>
      writeEnabled(input, (sql) => continueAuthorization(sql, input), null),
    exchangeCode: (input: CodeExchange) => writeEnabled(input, (sql) => exchangeCode(sql, input), null),
    refreshTokens: (input: RefreshRequest) => writeEnabled(input, (sql) => refreshTokens(sql, input), null),
    verifyAccessToken: (input: AccessRequest) => read((sql) => verifyAccessToken(sql, input)),
    listGrants: (input: TimedScope) => read((sql) => listGrants(sql, input)),
    revokeGrant: (input: GrantRevocation) => write((sql) => revokeGrant(sql, input)),
    revokeToken: (input: TokenRevocation) => writeEnabled(input, (sql) => revokeToken(sql, input), undefined),
  };
}
