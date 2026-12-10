import type { ui } from "@canopy/contracts";
import { SqlClient } from "effect/sql";
import { draftClock, listComposerDrafts } from "./query.ts";
import { composerDraftStore } from "./store.ts";

/** Composer drafts of one owner for code outside the database layer: each effect reads the current client itself. */
export function ownerComposerDrafts(owner: string) {
  const store = (sql: SqlClient.SqlClient) => composerDraftStore(sql, owner);

  return {
    save: (request: ui.SaveComposerDraftRequest, remoteTitle?: string) =>
      SqlClient.SqlClient.use((sql) => store(sql).save(request, remoteTitle)),
    continue: (request: ui.ContinueComposerDraftRequest) =>
      SqlClient.SqlClient.use((sql) => store(sql).continue(request)),
    remove: (request: ui.DeleteComposerDraftRequest) => SqlClient.SqlClient.use((sql) => store(sql).remove(request)),
    list: (request: ui.ListComposerDraftsRequest) =>
      SqlClient.SqlClient.use((sql) => listComposerDrafts(sql, owner, request)),
    clock: () => SqlClient.SqlClient.use((sql) => draftClock(sql, owner)),
  };
}
