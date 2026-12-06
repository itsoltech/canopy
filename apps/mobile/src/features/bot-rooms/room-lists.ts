import { useAppearance } from "../../state/appearance";
import { useOverview } from "../../state/overview";
import { useSharedQuery } from "../../state/queries";
import { useQueryRefresh } from "../../state/query-refresh";
import { useSession } from "../../state/session";
import { useVisibility } from "../../ui/viewport";
import { readRoomList, roomListKey } from "./read-room-list";

export function useRoomCapabilities() {
  const { client, active, online } = useSession();
  const { botsEnabled, threadsEnabled } = useAppearance();

  const visible = useVisibility();
  const watch = !!client && botsEnabled && online && active && visible;

  const caps = useSharedQuery(
    "GetClientCapabilities",
    (signal) => client!.api.getClientCapabilities({}, { signal, timeoutMs: 20_000 }),
    watch,
    30_000,
  );

  useQueryRefresh("GetClientCapabilities", 15_000, watch && !!caps.error);
  const methods = caps.data?.methods ?? [];
  const read = botsEnabled && methods.includes("ListBotRooms") && methods.includes("GetBotRoom");

  return {
    read,
    create: read && threadsEnabled && methods.includes("CreateBotRoom"),
    error: caps.error,
    reload: caps.reload,
  };
}

/** A per-project read includes archived rooms. Older gateways need one request per project for the sidebar. */
export function useRoomList(projectId?: string) {
  const { client, queries, expired, online, active } = useSession();
  const { projects } = useOverview();
  const caps = useRoomCapabilities();
  const { read } = caps;
  const visible = useVisibility();

  const localProjects = projects
    .filter((p) => p.kind === "project" && !p.archivedAt && !p.nodeId)
    .map((p) => p.id)
    .sort();

  const key = roomListKey(projectId, localProjects);
  const watch = !!client && read && active && online && visible;

  const result = useSharedQuery(
    key,
    (signal) => readRoomList(client!, queries, (source) => void expired(source), projectId, localProjects, signal),
    watch,
    0,
  );

  useQueryRefresh(key, 15_000, watch);

  return {
    ...result,
    error: result.error || caps.error,
    reload: caps.error ? caps.reload : result.reload,
    rooms: read ? result.data : undefined,
    pending: watch && !result.loaded && !result.error,
  };
}
