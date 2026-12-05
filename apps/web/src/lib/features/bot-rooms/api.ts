import { ui } from "@canopy/contracts";
import { requestJson, type JsonBody } from "#lib/shared/http.ts";
import { decode } from "#lib/shared/wire.ts";

const base = "/api/bot-rooms";
const roomPath = (id: string) => `${base}/${encodeURIComponent(id)}`;
export const roomHref = (id: string) => `/bots/rooms/${encodeURIComponent(id)}`;

export function retryKey() {
  let previous: string | undefined;
  let id = "";

  return (body: JsonBody) => {
    const key = JSON.stringify(body);

    if (previous !== key) {
      previous = key;
      id = crypto.randomUUID();
    }

    return id;
  };
}

export async function listRooms(projectId: string) {
  const params = new URLSearchParams({ projectId, includeArchived: "1" });

  return decode(ui.ListBotRoomsResponseSchema, await requestJson("GET", `${base}?${params}`)).rooms;
}

export async function listActiveRooms(projectIds: readonly string[]) {
  const view = decode(ui.ListBotRoomsResponseSchema, await requestJson("GET", base));

  if (view.allProjects) return view.rooms;

  // Gateways with the original room API only list one project at a time.
  const groups = await Promise.all(projectIds.map(listRooms));

  return groups.flat().filter((room) => !room.archived);
}

export async function getRoom(id: string, before?: bigint) {
  return decode(
    ui.BotRoomViewSchema,
    await requestJson("GET", roomPath(id) + (before ? `?beforeSequence=${before}` : "")),
  );
}

export async function getRoomActivity(id: string) {
  return decode(ui.GetBotRoomActivityResponseSchema, await requestJson("GET", roomPath(id) + "/activity"));
}

export async function saveRoom(
  projectId: string,
  roomId: string | undefined,
  expectedEpoch: number,
  name: string,
  memberBotIds: string[],
  leadBotId: string,
  key: ReturnType<typeof retryKey>,
) {
  const body = { name, memberBotIds, leadBotId: leadBotId || undefined };

  const response = roomId
    ? await requestJson("PATCH", roomPath(roomId), { ...body, expectedEpoch })
    : await requestJson("POST", base, { ...body, projectId, clientRequestId: key({ projectId, ...body }) });

  const view = decode(ui.BotRoomViewSchema, response);
  window.dispatchEvent(new Event("bot-rooms-changed"));

  return view;
}

export type MaterialSelection = {
  attachmentId?: string;
  operationId?: string;
  fields: string[];
  sourceRevision?: string;
};

export async function previewMaterial(room: ui.BotRoom, selection: MaterialSelection) {
  return decode(
    ui.BotRoomMaterialPreviewSchema,
    await requestJson("POST", roomPath(room.id) + "/materials/preview", { expectedEpoch: room.epoch, selection }),
  );
}

export async function postMessage(room: ui.BotRoom, body: Record<string, JsonBody>, key: ReturnType<typeof retryKey>) {
  const request = { ...body, expectedEpoch: room.epoch };

  const view = decode(
    ui.BotRoomViewSchema,
    await requestJson("POST", roomPath(room.id) + "/messages", { ...request, clientRequestId: key(request) }),
  );

  window.dispatchEvent(new Event("bot-rooms-changed"));

  return view;
}

export type Control = {
  action: string;
  discussionId?: string;
  assignmentId?: string;
  leadBotId?: string;
  materialId?: string;
};

export async function controlRoom(room: ui.BotRoom, control: Control, key: ReturnType<typeof retryKey>) {
  const request = { ...control, expectedEpoch: room.epoch };

  const view = decode(
    ui.BotRoomViewSchema,
    await requestJson("POST", roomPath(room.id) + "/control", { ...request, clientRequestId: key(request) }),
  );

  if (control.action === "archive" || control.action === "reset") window.dispatchEvent(new Event("bot-rooms-changed"));

  return view;
}

export type ScopeKind = "project" | "room" | "bot";

const finishPath = (kind: ScopeKind, id: string) => `/api/bot-finish/${kind}/${encodeURIComponent(id)}`;

export async function finishPolicy(kind: ScopeKind, id: string, mode?: string) {
  return decode(
    ui.BotFinishPolicySchema,
    await requestJson(mode ? "PATCH" : "GET", finishPath(kind, id), mode ? { mode } : undefined),
  );
}

export async function finishFindings(kind: "project" | "bot", id: string) {
  return decode(ui.ListBotFinishFindingsResponseSchema, await requestJson("GET", finishPath(kind, id) + "/findings"))
    .findings;
}
