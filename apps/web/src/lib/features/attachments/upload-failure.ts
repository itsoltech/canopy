import { MAX_ATTACHMENT_IMAGE_PIXELS } from "@canopy/domain/attachment-preview";
import { isJsonObject, isString, type JsonValue } from "#lib/shared/json.ts";

/** Match known gateway rejections, never echo a response body or a private file name in the composer. */
function rejection(status: number, response: JsonValue) {
  const reason = isJsonObject(response) ? response["message"] : undefined;

  if (status === 400 && isString(reason)) {
    if (reason.endsWith("could not be read as an image"))
      return "Canopy couldn’t read this image. Export it as a PNG or JPEG and attach the new file.";

    if (reason.includes("megapixels"))
      return `The image is too large. Resize it to ${MAX_ATTACHMENT_IMAGE_PIXELS / 1e6} megapixels or less.`;

    if (reason.endsWith("programs cannot be attached")) return "Canopy blocks programs. Remove this attachment.";

    if (reason.includes("files can be up to")) return "The file exceeds the upload limit. Choose a smaller file.";

    if (reason === "Bad file name") return "Canopy couldn’t read the file name. Rename the file and attach it again.";
  }

  if (status === 413) return "The file exceeds the upload limit. Choose a smaller file.";

  if (status === 401 || status === 403) return "Canopy denied the upload. Check your access or remove the attachment.";

  return "Canopy couldn’t attach this file. Remove it and choose another file.";
}

/** A success without a usable attachment id is also an unconfirmed upload. */
export function uploadFailure(status: number, response: JsonValue) {
  if (status === 409 && isJsonObject(response) && response["scope"] === "computer")
    return { retryable: true, message: "The linked computer is unavailable. Retry when it reconnects." };

  if (status === 429) return { retryable: true, message: "The gateway is busy. Wait a moment before retrying." };

  if (status === 408 || status === 504)
    return { retryable: true, message: "The upload timed out. Check your connection before retrying." };

  if (status === 0 || status >= 500 || (status >= 200 && status < 300))
    return { retryable: true, message: "Canopy couldn’t confirm the upload. Check your connection before retrying." };

  return { retryable: false, message: rejection(status, response) };
}
