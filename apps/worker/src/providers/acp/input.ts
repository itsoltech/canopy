import { readFile } from "node:fs/promises";
import type { InputAttachment, UserInput } from "@canopy/contracts";
import type { Content, InitializeResult } from "@canopy/acp";
import { inlineAudioMime, interleaveMedia, isInlineImage, placedIds } from "../../attachments/inline.ts";
import { threadInstructions } from "../thread-instructions.ts";

type PromptCapabilities = NonNullable<InitializeResult["agentCapabilities"]>["promptCapabilities"];

/** Embed supported media at its marker, or after the message if it has no marker. */
async function buildPrompt(
  prefix: string,
  input: Pick<UserInput, "text" | "mentions" | "attachments">,
  capabilities: PromptCapabilities,
): Promise<Content[]> {
  const prompt: Content[] = [];

  const audioMime = (file: InputAttachment) => (capabilities?.audio === true ? inlineAudioMime(file) : undefined);

  const classify = (file: InputAttachment) => {
    if (capabilities?.image === true && isInlineImage(file)) return "image";

    if (audioMime(file)) return "audio";

    return undefined;
  };

  for (const part of interleaveMedia(input, classify)) {
    if (part.type !== "text") prompt.push(await mediaBlock(part.attachment, part.type, audioMime(part.attachment)));
    else if (prompt.length === 0) prompt.push({ type: "text", text: [prefix, part.text].filter(Boolean).join("\n\n") });
    else if (part.text) prompt.push({ type: "text", text: part.text });
  }

  const placed = placedIds(input.mentions, input.text.length);

  for (const attachment of input.attachments) {
    if (placed.has(attachment.attachmentId)) continue;

    const mime = audioMime(attachment);

    if (attachment.mimeType.startsWith("image/") && capabilities?.image === true)
      prompt.push(await mediaBlock(attachment, "image"));
    else if (mime) prompt.push(await mediaBlock(attachment, "audio", mime));
    else prompt.push({ type: "text", text: `Attachment: ${attachment.path}` });
  }

  return prompt;
}

export function acpPrompt(
  instructions: string,
  input: Pick<UserInput, "text" | "mentions" | "attachments">,
  capabilities: PromptCapabilities,
): Promise<Content[]> {
  return buildPrompt(`Canopy thread instructions:\n${threadInstructions(instructions)}`, input, capabilities);
}

/** Mid-turn steer prompt: omits thread instructions already sent with the running turn. */
export function acpSteerPrompt(
  input: Pick<UserInput, "text" | "mentions" | "attachments">,
  capabilities: PromptCapabilities,
): Promise<Content[]> {
  return buildPrompt("", input, capabilities);
}

async function mediaBlock(file: InputAttachment, type: "image" | "audio", mimeType = file.mimeType): Promise<Content> {
  const data = (await readFile(file.path)).toString("base64");

  return { type, data, mimeType };
}
