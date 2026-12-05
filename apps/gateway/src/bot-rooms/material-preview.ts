import type { ui } from "@canopy/contracts";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { Invalid } from "../store/errors.ts";
import { previewRoomMaterial } from "./room-materials.ts";

export function previewBotRoomMaterial(owner: string, request: ui.PreviewBotRoomMaterialRequest) {
  const { selection } = request;

  if (!selection) return Effect.fail(new Invalid("Choose a material to preview."));

  return SqlClient.SqlClient.use((sql) =>
    previewRoomMaterial(sql, owner, request.roomId, request.expectedEpoch, selection),
  );
}
