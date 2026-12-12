import type { JsonValue } from "@canopy/domain";
import type { MediaPart } from "../media/index.ts";
import type { ViewImageResult } from "../images/index.ts";
import { threadSecretOutputGuard } from "../runtime/thread-secrets.ts";

export type McpAttachmentContent =
  | { type: "text"; text: string }
  | { type: "image" | "audio"; data: string; mimeType: string };

export interface McpAttachmentResult {
  content: McpAttachmentContent[];
  isError: boolean;
}

export interface ThreadMediaOptions {
  viewImage?(threadId: string, cwd: string, path: string, original?: boolean): Promise<ViewImageResult>;
  readMedia?(threadId: string, cwd: string, name: string, args: JsonValue, audio: boolean): Promise<MediaPart[]>;
}

export interface McpMediaOptions {
  viewImage?(path: string, original?: boolean): Promise<ViewImageResult>;
  readMedia?(name: string, args: JsonValue, audio: boolean): Promise<MediaPart[]>;
}

export function scopedMedia(
  { viewImage, readMedia }: ThreadMediaOptions,
  threadId: string,
  cwd: string,
): McpMediaOptions {
  return {
    ...(viewImage && { viewImage: (path, original) => viewImage(threadId, cwd, path, original) }),
    ...(readMedia && { readMedia: (name, args, audio) => readMedia(threadId, cwd, name, args, audio) }),
  };
}

export async function mediaToolResult(
  read: NonNullable<McpMediaOptions["readMedia"]>,
  threadId: string,
  name: string,
  args: JsonValue,
  audio: boolean,
): Promise<McpAttachmentResult> {
  const { redact } = threadSecretOutputGuard(threadId);

  try {
    const parts = await read(name, args, audio);
    const content: McpAttachmentContent[] = [];

    for (const part of parts) {
      if (part.type === "text") content.push({ type: "text", text: redact(part.text) });
      else if (part.type === "image" || audio)
        content.push({ type: part.type, data: part.base64, mimeType: part.mimeType });
    }

    return { content, isError: false };
  } catch (error) {
    const message = error instanceof Error ? redact(error.message) : "Could not read media";

    return { content: [{ type: "text", text: message }], isError: true };
  }
}
