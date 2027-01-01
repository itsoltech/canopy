import { createHash } from "node:crypto";
import type { Database } from "bun:sqlite";
import { Schema } from "effect";

const offsets = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(Schema.Tuple([Schema.Int, Schema.String]))),
);

const images = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)));

// Positions refer to UTF-16 offsets in the shortened text. Never parse and
// reserialize provider JSON: even a large numeric literal must survive unchanged.
function expandImages(text: string, references: string | null, encoded: string | null) {
  if (references === null) return text;
  const data = images(encoded);
  const parts: string[] = [];
  let previous = 0;
  let length = text.length;

  for (const [offset, hash] of offsets(references)) {
    const value = data[hash];

    if (!/^[a-f0-9]{64}$/.test(hash) || !value || offset < previous || offset > text.length)
      throw new Error("Missing or invalid event image reference");
    length += value.length;

    if (length > 32 * 1024 * 1024) throw new Error("Event image expansion exceeds storage limit");
    parts.push(text.slice(previous, offset), value);
    previous = offset;
  }

  return parts.join("") + text.slice(previous);
}

export function registerStoredImages(db: Database) {
  db.function("canopy_image_base64", { deterministic: true }, (data: Uint8Array | null, hash: string) => {
    if (!data || createHash("sha256").update(data).digest("hex") !== hash)
      throw new Error("Invalid stored event image");

    return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("base64");
  });
  db.function("canopy_expand_images", { deterministic: true }, expandImages);
}
