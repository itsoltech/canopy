import { ui } from "@canopy/contracts";
import { requestJson } from "#lib/shared/http.ts";
import { decode } from "#lib/shared/wire.ts";

const filesPath = (threadId: string) => `/api/threads/${encodeURIComponent(threadId)}/files`;

/** Calls wait on the worker (30 s in the gateway). */
const TIMEOUT_MS = 40_000;

export function workspaceImageUrl(threadId: string, path: string, itemId: string): string {
  return `${filesPath(threadId)}?${new URLSearchParams({ path, itemId, image: "1" })}`;
}

export function workspaceMediaUrl(kind: "video" | "model", threadId: string, path: string, itemId?: string): string {
  const query = new URLSearchParams({ path });

  if (itemId) query.set("itemId", itemId);

  return `${filesPath(threadId)}/${kind}?${query}`;
}

export async function readFile(
  threadId: string,
  path: string,
  itemId = "",
  expectedSha256 = "",
  signal?: AbortSignal,
  includeModelSource = false,
): Promise<ui.ThreadFile> {
  const query = new URLSearchParams({ path, itemId, expectedSha256, omitVideoContent: "1" });

  if (!includeModelSource) query.set("omitLargeModelContent", "1");

  return decode(
    ui.ThreadFileSchema,
    await requestJson("GET", `${filesPath(threadId)}?${query}`, undefined, TIMEOUT_MS, signal),
  );
}

export async function prepareFileDownload(
  threadId: string,
  path: string,
  itemId: string,
  downloadId?: string,
): Promise<string> {
  const query = new URLSearchParams({ path, itemId });
  const endpoint = `${filesPath(threadId)}/download`;
  await requestJson("GET", `${endpoint}?${query}&check=1`, undefined, TIMEOUT_MS);

  if (downloadId) query.set("downloadId", downloadId);

  return `${endpoint}?${query}`;
}

export async function writeFile(
  threadId: string,
  path: string,
  text: string,
  expectedSha256: string,
  expectedRootIdentity = "",
): Promise<ui.ThreadFile> {
  const body = { path, text, expectedSha256, expectedRootIdentity };

  if (new TextEncoder().encode(JSON.stringify(body)).byteLength > 512 * 1024)
    throw new Error("These edits exceed the save limit. Reduce the file size, then retry.");

  return decode(ui.ThreadFileSchema, await requestJson("PUT", filesPath(threadId), body, TIMEOUT_MS));
}

export async function deleteFile(
  threadId: string,
  path: string,
  expectedSha256: string,
  expectedRootIdentity = "",
): Promise<void> {
  await requestJson("DELETE", filesPath(threadId), { path, expectedSha256, expectedRootIdentity }, TIMEOUT_MS);
}

/** The worker's computer opens the file in its default app. */
export async function openFile(threadId: string, path: string): Promise<void> {
  await requestJson("POST", `${filesPath(threadId)}/open`, { path }, TIMEOUT_MS);
}

/** Selects the file in this desktop's native file manager. */
export async function revealFile(threadId: string, path: string, itemId = ""): Promise<void> {
  await requestJson("POST", `${filesPath(threadId)}/reveal`, { path, itemId }, TIMEOUT_MS);
}
