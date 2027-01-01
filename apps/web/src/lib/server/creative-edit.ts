import type { Client } from "@connectrpc/connect";
import { error, json } from "@sveltejs/kit";
import { Schema } from "effect";
import type { ui } from "@canopy/contracts";
import { bffTarget } from "@canopy/domain/bff-target";
import { isEntityId } from "@canopy/domain/computers";
import {
  isCreativePath,
  parseCreativeAction,
  parseCreativeResult,
  type CreativeAction,
  type CreativeResult,
} from "@canopy/domain/creative-preview";
import { validExactThreadFilePath } from "@canopy/domain/thread-files";
import { readBody } from "./body.ts";
import { requireSameOrigin } from "./files.ts";
import type { RpcHandler } from "./rpc-route.ts";

const Body = Schema.Struct({ path: Schema.String, action: Schema.Json });
const invalid = "The edit is invalid. Check the values and project paths.";
const invalidResult = "Canopy could not verify the edit result. Check the preview and source files before retrying.";
const changed = "The gateway changed. Reopen this preview.";

function readAction(text: string): CreativeAction {
  try {
    return parseCreativeAction(text);
  } catch {
    error(400, invalid);
  }
}

function readResult(action: CreativeAction, text: string): CreativeResult {
  let result: CreativeResult;

  try {
    result = parseCreativeResult(text);
  } catch {
    error(502, invalidResult);
  }

  if (action.kind === "inspect") {
    if (result.kind !== "inspection" || result.revision !== action.revision) error(502, invalidResult);
  } else if (result.kind !== "job" || (action.kind !== "start" && result.id !== action.id)) {
    error(502, invalidResult);
  }

  return result;
}

type Edit = Client<typeof ui.GatewayService>["creativeEdit"];

/** Starting a render runs project code. Only the authenticated gateway resolves the owner and workspace. */
export function createCreativeEditPost(edit: Edit): RpcHandler<{ threadId: string }> {
  return async ({ params, request, url }) => {
    requireSameOrigin(request, url);
    const { threadId } = params;

    if (!isEntityId(threadId)) error(400, "Open a thread to edit the preview.");

    if (threadId.includes("~")) error(409, "Open this thread on its home gateway to edit the preview.");

    const target = bffTarget();
    const { path, action: input } = await readBody(request, Body, invalid);

    if (!validExactThreadFilePath(path) || !isCreativePath(path))
      error(400, "Open a Creative preview in this workspace.");
    const actionJson = JSON.stringify(input);
    const action = readAction(actionJson);

    if (target !== bffTarget()) error(409, changed);
    request.signal.throwIfAborted();

    const response = await edit({ threadId, path, actionJson }, { signal: request.signal, timeoutMs: 35_000 });

    if (target !== bffTarget()) error(409, changed);

    return json(readResult(action, response.resultJson), { headers: { "cache-control": "private, no-store" } });
  };
}
