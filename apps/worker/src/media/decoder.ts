import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { readScopedFile, type ViewImageScope } from "../images/view-image.ts";

// Exclude playlists, concatenation scripts and network protocols. Only the private
// snapshot is passed to the decoder, never a path controlled by the caller.
const inputOptions = [
  "-v",
  "error",
  "-max_alloc",
  "134217728",
  "-protocol_whitelist",
  "file",
  "-format_whitelist",
  "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,wav,mp3,ogg,flac,aac,avi,mpeg,mpegts",
  "-threads",
  "1",
];

const probeSchema = Schema.Struct({
  streams: Schema.Array(
    Schema.Struct({
      codec_type: Schema.String,
      codec_name: Schema.optionalKey(Schema.String),
      width: Schema.optionalKey(Schema.Int),
      height: Schema.optionalKey(Schema.Int),
      avg_frame_rate: Schema.optionalKey(Schema.String),
      sample_rate: Schema.optionalKey(Schema.String),
      channels: Schema.optionalKey(Schema.Int),
      disposition: Schema.optionalKey(Schema.Struct({ attached_pic: Schema.Int })),
    }),
  ),
  format: Schema.Struct({ duration: Schema.optionalKey(Schema.String) }),
});

let active = 0;

export async function withRecording<T>(
  path: string,
  scope: ViewImageScope,
  verify: ((data: Uint8Array) => void) | undefined,
  read: (file: string) => Promise<T>,
): Promise<T> {
  if (active >= 2) throw new Error("The media decoder is busy. Retry after another read finishes.");
  active++;

  try {
    const { data } = readScopedFile(path, scope, 128 * 1024 ** 2);
    verify?.(data);
    const dir = await mkdtemp(join(tmpdir(), "canopy-media-"));

    try {
      const file = join(dir, "input");
      await writeFile(file, data, { mode: 0o600, flag: "wx" });

      return await read(file);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  } finally {
    active--;
  }
}

function run(binary: "ffmpeg" | "ffprobe", args: string[], maxBuffer: number): Promise<Buffer> {
  const exe = Bun.which(binary);

  if (!exe) throw new Error("Install FFmpeg (ffmpeg and ffprobe) on the worker and make both available on PATH.");

  return new Promise((resolve, reject) => {
    execFile(
      exe,
      args,
      {
        encoding: "buffer",
        maxBuffer,
        timeout: 20000,
        killSignal: "SIGKILL",
        windowsHide: true,
        env: { SystemRoot: process.env["SystemRoot"], LANG: "C" },
      },
      (error, stdout) => {
        if (error)
          reject(
            new Error("Cannot decode this recording. Check its format or request a shorter clip at lower resolution."),
          );
        else resolve(stdout);
      },
    );
  });
}

export async function probe(file: string) {
  const output = await run(
    "ffprobe",
    [
      ...inputOptions,
      "-show_entries",
      "stream=codec_type,codec_name,width,height,avg_frame_rate,sample_rate,channels:stream_disposition=attached_pic:format=duration",
      "-of",
      "json",
      "-i",
      file,
    ],
    65536,
  );

  const info = Schema.decodeUnknownSync(Schema.fromJsonString(probeSchema))(output.toString());
  const video = info.streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const audio = info.streams.find((s) => s.codec_type === "audio");
  const duration = Number(info.format.duration);

  if (!video && !audio) throw new Error("This file has no video or audio stream.");

  return { duration: Number.isFinite(duration) && duration > 0 ? duration : undefined, video, audio };
}

export interface Clip {
  file: string;
  start: number;
  length: number;
}

function decode(clip: Clip, args: string[], budget: number) {
  return run(
    "ffmpeg",
    [
      "-nostdin",
      ...inputOptions,
      "-ss",
      clip.start.toFixed(6),
      "-i",
      clip.file,
      "-t",
      clip.length.toFixed(6),
      "-threads",
      "1",
      ...args,
      "pipe:1",
    ],
    budget,
  );
}

export async function sound(clip: Clip) {
  // PCM in a seekable WAV header. Streaming WAV muxers leave both lengths unknown.
  const pcm = await decode(
    clip,
    ["-map", "0:a:0", "-af", "aresample=async=1:first_pts=0", "-ac", "1", "-ar", "16000", "-f", "s16le"],
    2 * 1024 ** 2,
  );

  if (pcm.length < 400) throw new Error("No usable audio in this time range.");
  const header = Buffer.alloc(44);
  header.write("RIFF");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);

  return Buffer.concat([header, pcm]).toString("base64");
}

export async function frames(clip: Clip, fps: number, edge: number, count: number) {
  const scale = `scale=w='min(${edge},iw)':h='min(${edge},ih)':force_original_aspect_ratio=decrease`;

  const data = await decode(
    clip,
    [
      "-map",
      "0:V:0",
      "-vf",
      `fps=${fps}:start_time=0:round=up,${scale}`,
      "-frames:v",
      String(count),
      "-q:v",
      "4",
      "-f",
      "mpjpeg",
    ],
    4 * 1024 ** 2,
  );

  const images: string[] = [];
  let at = 0;

  while (at < data.length && images.length < count) {
    const header = data.indexOf("\r\n\r\n", at);

    if (header < 0) break;
    const size = Number(/Content-length: (\d+)/i.exec(data.toString("ascii", at, header))?.[1]);
    at = header + 4;

    if (!size || at + size > data.length) throw new Error("Invalid frame from the media decoder.");
    images.push(data.toString("base64", at, at + size));
    at += size;
  }

  if (!images.length) throw new Error("No video frames in this time range.");

  return images;
}
