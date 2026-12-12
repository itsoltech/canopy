/** Only verified binary formats can be served inline. Older uploads can still get a player by name. */
const formats = new Map([
  ["mp3", "audio/mpeg"],
  ["wav", "audio/wav"],
  ["wave", "audio/wav"],
  ["m4a", "audio/mp4"],
  ["m4b", "audio/mp4"],
  ["ogg", "audio/ogg"],
  ["oga", "audio/ogg"],
  ["opus", "audio/ogg"],
  ["weba", "audio/webm"],
  ["flac", "audio/flac"],
  ["aac", "audio/aac"],
]);

export const INLINE_AUDIO_TYPES: ReadonlySet<string> = new Set(formats.values());

export function attachmentAudioType(file: { name: string; mimeType: string }): string | undefined {
  const mime = file.mimeType.split(";", 1)[0]?.trim().toLowerCase();

  if (mime && INLINE_AUDIO_TYPES.has(mime)) return mime;

  if (mime === "audio/x-wav" || mime === "audio/wave") return "audio/wav";

  if (mime === "audio/mp3") return "audio/mpeg";

  if (mime === "audio/x-m4a") return "audio/mp4";

  if (mime && mime !== "application/octet-stream") return undefined;
  const extension = /\.([a-z0-9]+)$/i.exec(file.name)?.[1];

  return extension ? formats.get(extension.toLowerCase()) : undefined;
}

/** Container signatures only. Do not treat arbitrary Ogg streams or ID3-tagged binaries as music. */
export function audioSignature(data: Uint8Array): string | undefined {
  const prefix = String.fromCharCode(...data.subarray(0, 40));

  if (prefix.startsWith("RIFF") && prefix.startsWith("WAVE", 8)) return "audio/wav";

  if (prefix.startsWith("fLaC")) return "audio/flac";

  if (prefix.startsWith("ftypM4A ", 4) || prefix.startsWith("ftypM4B ", 4)) return "audio/mp4";

  if (prefix.startsWith("OggS") && data[4] === 0 && data[26]) {
    const start = 27 + data[26];
    const packet = String.fromCharCode(...data.subarray(start, start + 8));

    if (packet === "OpusHead" || packet.startsWith("\x01vorbis") || packet.startsWith("\x7fFLAC")) return "audio/ogg";
  }

  let offset = 0;

  if (prefix.startsWith("ID3") && data.length >= 10) {
    for (const byte of data.subarray(6, 10)) {
      if (byte > 127) return undefined;
      offset = offset * 128 + byte;
    }

    offset += 10;
  }

  if (data[offset] !== 0xff || data.length < offset + 4) return undefined;
  const flags = data[offset + 1]!;
  const rates = data[offset + 2]!;

  if ((flags & 0xf6) === 0xf0 && data.length >= offset + 7 && (rates & 0x3c) < 0x34) return "audio/aac";

  // MPEG audio frame sync, valid version, layer III, bitrate and sampling frequency.
  if ((flags & 0xe6) === 0xe2 && (flags & 0x18) !== 8 && (rates & 0xf0) !== 0xf0 && (rates & 0x0c) !== 0x0c)
    return "audio/mpeg";

  return undefined;
}
