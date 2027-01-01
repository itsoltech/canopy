import {
  isCreativePath,
  parseCreativeResult,
  type CreativeAction,
  type CreativeResult,
} from "@canopy/domain/creative-preview";
import { validExactThreadFilePath } from "@canopy/domain/thread-files";
import type { WorkspaceFileTarget } from "@canopy/domain/workspace-file";
import { HttpError, requestJson } from "#lib/shared/http.ts";

export async function creativeEdit(
  target: WorkspaceFileTarget,
  action: CreativeAction,
  signal?: AbortSignal,
): Promise<CreativeResult> {
  signal?.throwIfAborted();
  const { threadId, path } = target;

  if (!validExactThreadFilePath(path) || !isCreativePath(path))
    throw new Error("Open a Creative preview in this workspace.");

  const url = `/api/threads/${encodeURIComponent(threadId)}/files/creative-edit`;

  const result = await requestJson("POST", url, { path, action }, undefined, signal, {
    "x-requested-with": "canopy",
  }).catch((cause) => {
    signal?.throwIfAborted();

    if (cause instanceof HttpError) throw cause;

    if (action.kind === "start")
      throw new Error("Canopy lost the render response. Check the preview and source files before retrying.");
    throw new Error("Canopy could not reach the gateway. Check the connection, then retry.");
  });

  signal?.throwIfAborted();

  return parseCreativeResult(JSON.stringify(result));
}
