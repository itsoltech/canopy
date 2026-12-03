import { runDatabase } from "../database-runner.ts";
import { harnessOf } from "@canopy/domain/harnesses";
import { storedAdvisor, storeAdvisor } from "../store/thread-advisor.ts";
import { ui, type computerLink } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { ConfigIds } from "../api/routed-config.ts";
import { instanceIds, mapInstanceIds } from "../config-sync/aliases.ts";
import { MoveRefused, threadRowJson } from "./move-payload.ts";
import { movesState } from "./moves-context.ts";
import type { ComputerMoves } from "./moves.ts";

// Local slugs cannot contain a colon. Legacy moves and links without configuration sharing use plain slugs.
const GLOBAL = "global:";

export async function moveProfiles(moves: ComputerMoves, peer: string) {
  const { store, host } = moves[movesState];

  if (!(await ConfigIds.carries(host.core, peer))) return;

  return runDatabase(
    store.runtime,
    Effect.flatMap(SqlClient.SqlClient, (sql) => instanceIds(sql, store.owner, true)),
  );
}

type Profiles = Awaited<ReturnType<typeof moveProfiles>>;

export function wireProfile(ids: Profiles, harness: string, id: string) {
  if (!ids || !id || id === "native") return id;
  const global = ids.toGlobal(harness, id);

  // An equal slug can name independently created accounts before the peers converge. The shared field clock proves lineage.
  return `${GLOBAL}${global}:${ids.fieldClock(harness, global) ?? ""}`;
}

export function existingProfile(ids: Profiles, harness: string, id: string) {
  if (!id.startsWith(GLOBAL)) return id;
  const [, global, clock] = id.split(":");

  if (!global || !clock || !ids) return;
  const local = ids.findLocal(harness, global);

  return local && ids.fieldClock(harness, ids.toGlobal(harness, local)) === clock ? local : undefined;
}

export function localProfile(ids: Profiles, harness: string, id: string) {
  const local = existingProfile(ids, harness, id);

  if (local === undefined)
    throw new MoveRefused("Share the provider instance with the other computer before moving this thread.");

  return local;
}

function moveAdvisor(value: ReturnType<typeof threadRowJson>["settings"]["advisor"], ids: Profiles, incoming: boolean) {
  const advisor = storedAdvisor(value);
  const provider = advisor && harnessOf(advisor.provider);

  if (!advisor?.model || !provider || advisor.providerProfileId === "native") return value;

  const profile = advisor.providerProfileId;
  const mapped = incoming ? (existingProfile(ids, provider, profile) ?? profile) : wireProfile(ids, provider, profile);

  return mapped === profile ? value : storeAdvisor({ ...advisor, providerProfileId: mapped });
}

export function moveThreadProfiles(threads: computerLink.ThreadMove, ids: Profiles, incoming: boolean) {
  const map = incoming ? localProfile : wireProfile;

  for (const t of threads.threads) {
    const row = threadRowJson(t.rowJson);

    const advisor = moveAdvisor(row.settings.advisor, ids, incoming);

    const provider_profile_id =
      row.provider_binding_id && row.provider_profile_id
        ? map(ids, row.provider, row.provider_profile_id)
        : row.provider_profile_id;

    if (provider_profile_id !== row.provider_profile_id || advisor !== row.settings.advisor)
      t.rowJson = JSON.stringify({ ...row, provider_profile_id, settings: { ...row.settings, advisor } });

    if (!row.provider_binding_id) continue;

    // A retired historical profile can be absent here. Its saved display label and global ID still identify it.
    if (t.history)
      mapInstanceIds(ui.ThreadSnapshotSchema, t.history, (h, id) =>
        incoming ? (existingProfile(ids, h, id) ?? id.split(":")[1] ?? id) : wireProfile(ids, h, id),
      );
  }
}
