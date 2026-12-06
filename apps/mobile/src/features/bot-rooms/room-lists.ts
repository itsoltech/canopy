import { useAppearance } from "../../state/appearance";
import { useOverview } from "../../state/overview";
import { useSharedQuery } from "../../state/queries";
import { useQueryRefresh } from "../../state/query-refresh";
import { useSession } from "../../state/session";
import { useVisibility } from "../../ui/viewport";
import { readRoomList, roomListKey } from "./read-room-list";

export function useRoomCapabilities() {
  const { client, active, online } = useSession();
  const { botsEnabled } = useAppearance();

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

  const independent = !!caps.data?.independentBotGroups;

  return {
    read,
    independent,
    create: read && independent && methods.includes("CreateBotRoom"),
    edit: read && independent && methods.includes("UpdateBotRoom"),
    archive: read && methods.includes("ControlBotRoom"),
    error: caps.error,
    reload: caps.reload,
  };
}

export function useRoomList() {
  const { client, queries, expired, online, active } = useSession();
  const { projects } = useOverview();
  const caps = useRoomCapabilities();
  const { read } = caps;
  const visible = useVisibility();

  const legacyProjects = caps.independent
    ? undefined
    : projects
        .filter((p) => p.kind === "project" && !p.archivedAt && !p.nodeId)
        .map((p) => p.id)
        .sort();

  const key = roomListKey(legacyProjects);
  const watch = !!client && read && active && online && visible;

  const result = useSharedQuery(
    key,
    (signal) => readRoomList(client!, queries, (source) => void expired(source), legacyProjects, signal),
    watch,
    10_000,
  );

  useQueryRefresh(key, 15_000, watch);

  return {
    ...result,
    error: result.error || caps.error,
    reload: caps.error ? caps.reload : result.reload,
    rooms: read ? result.data : undefined,
    canEdit: caps.edit,
    canArchive: caps.archive,
    pending: watch && !result.loaded && !result.error,
  };
}
