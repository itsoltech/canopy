import { Code, ConnectError } from "@connectrpc/connect";
import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { QueryCache } from "@canopy/domain/shared-query";
import type { routedMobileClient } from "../../api/routes";

type PairedClient = ReturnType<typeof routedMobileClient>;

// An expired pairing may still have mounted screens while its local storage is being cleared.
const revoked = new WeakSet<QueryCache>();

export function roomListKey(projectId: string | undefined, localProjects: string[]) {
  return projectId ? `ListBotRooms:project:${projectId}` : `ListBotRooms:active:${JSON.stringify(localProjects)}`;
}

function withdrawPreviews(queries: QueryCache, key: string, cause: unknown, expire: () => void) {
  if (queries.disposed || revoked.has(queries)) return;
  const { code } = ConnectError.from(cause);

  if (code !== Code.Unauthenticated && code !== Code.PermissionDenied && code !== Code.NotFound) return;

  if (key === "GetClientCapabilities") queries.set(key, create(ui.ClientCapabilitiesSchema), true);
  else queries.set(key, [], true);

  queries.forget((name) => name !== key && name.startsWith("ListBotRooms:"), false);

  if (code === Code.Unauthenticated) {
    revoked.add(queries);
    expire();
  }
}

/** Every consumer of the shared capabilities read uses this cache, including settings and room history. */
export function pairedQueries(client: PairedClient, expired: (source: PairedClient) => void, failure: string) {
  const queries = new QueryCache({
    failure: () => failure,
    onReadError(key, cause) {
      if (key === "GetClientCapabilities") withdrawPreviews(queries, key, cause, () => expired(client));
    },
  });

  return queries;
}

export async function readRoomList(
  client: PairedClient,
  queries: QueryCache,
  expired: (source: PairedClient) => void,
  projectId: string | undefined,
  localProjects: string[],
  signal: AbortSignal,
): Promise<ui.BotRoom[]> {
  if (revoked.has(queries)) return [];

  async function list(id?: string, includeArchived = false) {
    try {
      return await client.domains.bots.listBotRooms(
        { projectId: id ?? "", includeArchived },
        { signal, timeoutMs: 20_000 },
      );
    } catch (error) {
      if (!signal.aborted || ConnectError.from(error).code === Code.Unauthenticated) {
        withdrawPreviews(queries, roomListKey(projectId, localProjects), error, () => expired(client));
      }

      throw error;
    }
  }

  if (projectId) return (await list(projectId, true)).rooms;
  const all = await list();

  if (all.allProjects) return all.rooms;
  const lists = await Promise.all(localProjects.map((id) => list(id)));

  return lists.flatMap((result) => result.rooms).filter((room) => !room.archived);
}
