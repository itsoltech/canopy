import type { JsonValue, ToolJsonSpec } from "@canopy/domain";
import { Schema } from "effect";
import type { ViewImageScope } from "../images/view-image.ts";
import { frames, probe, sound, withRecording } from "./decoder.ts";

export type MediaPart = { type: "text"; text: string } | { type: "image" | "audio"; mimeType: string; base64: string };

function schemas(description = "Path in the working directory or a thread attachment path.") {
  const path = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)).annotate({
    description,
  });

  const seconds = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 86400 }));
  const range = { path, start: Schema.optionalKey(seconds), end: Schema.optionalKey(seconds) };
  const info = Schema.Struct({ path });
  const listen = Schema.Struct(range);

  const video = Schema.Struct({
    ...range,
    fps: Schema.optionalKey(Schema.Finite.check(Schema.isBetween({ minimum: 0.1, maximum: 30 }))),
    maxEdge: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 128, maximum: 2000 }))),
    audio: Schema.optionalKey(Schema.Boolean),
  });

  return { info, listen, video };
}

const defaults = schemas();
const { info, listen, video } = defaults;

export function mediaSpecs(audio: boolean, pathDescription?: string): ToolJsonSpec[] {
  const spec = pathDescription ? schemas(pathDescription) : defaults;

  const tools: ToolJsonSpec[] = [
    {
      name: "media_info",
      description:
        "Inspect a recording's duration, dimensions, frame rate, codecs and audio track before choosing a time range.",
      inputSchema: Schema.toJsonSchemaDocument(spec.info, { onExcessProperty: "error" }).schema,
    },
    {
      name: "view_video",
      description:
        "Inspect timestamped frames of a video. Set start and end in seconds (default first 15 seconds), fps (default 2, up to 32 frames per call) and maxEdge in pixels (default 768). Read up to 60 seconds per call. " +
        (audio
          ? "Includes synchronized sound when supported by the model. Set audio to false for frames only."
          : "Only frames are available."),
      inputSchema: Schema.toJsonSchemaDocument(spec.video, { onExcessProperty: "error" }).schema,
    },
  ];

  if (audio)
    tools.push({
      name: "listen_audio",
      description:
        "Listen to sound from an audio or video recording. Set start and end in seconds. Reads up to 60 seconds from start (default 0). Requires an audio-capable model.",
      inputSchema: Schema.toJsonSchemaDocument(spec.listen, { onExcessProperty: "error" }).schema,
    });

  return tools;
}

export function isMediaTool(name: string) {
  return name === "view_video" || name === "listen_audio" || name === "media_info";
}

export async function readMedia(
  name: string,
  args: JsonValue,
  scope: ViewImageScope,
  audio: boolean,
  verify?: (data: Uint8Array) => void,
): Promise<MediaPart[]> {
  if (!isMediaTool(name)) throw new Error("Unknown media tool.");
  const isVideo = name === "view_video";

  if (name === "listen_audio" && !audio) throw new Error("The current model does not accept audio.");

  const options: typeof video.Type = Schema.decodeUnknownSync(
    isVideo ? video : name === "listen_audio" ? listen : info,
  )(args, { onExcessProperty: "error" });

  return withRecording(options.path, scope, verify, async (file) => {
    const meta = await probe(file);

    if (name === "media_info")
      return [
        {
          type: "text",
          text: JSON.stringify({
            durationSeconds: meta.duration ?? null,
            video: meta.video ?? null,
            audio: meta.audio ?? null,
          }),
        },
      ];

    if (isVideo && !meta.video) throw new Error("This recording has no video track.");

    if (!isVideo && !meta.audio) throw new Error("This recording has no audio track.");

    if (options.audio && !audio) throw new Error("The current model does not accept audio. Request frames only.");
    const start = options.start ?? 0;
    const fps = options.fps ?? 2;
    const lengthDefault = isVideo ? Math.min(15, 32 / fps) : 60;
    const end = Math.min(options.end ?? start + lengthDefault, meta.duration ?? Infinity);
    const length = end - start;

    if (length < 0.0125 || length > 60)
      throw new Error("Choose a range within the recording lasting 0.0125 to 60 seconds.");
    const clip = { file, start, length };
    const parts: MediaPart[] = [];

    if (isVideo) {
      const count = Math.ceil(length * fps - 1e-8);

      if (count > 32) throw new Error("Choose a shorter range or lower fps to request at most 32 frames.");
      const images = await frames(clip, fps, options.maxEdge ?? 768, count);

      for (const [index, base64] of images.entries()) {
        parts.push(
          { type: "text", text: `Frame at ${(start + index / fps).toFixed(3)} s` },
          { type: "image", mimeType: "image/jpeg", base64 },
        );
      }
    }

    if (audio && meta.audio && options.audio !== false) {
      try {
        const base64 = await sound(clip);
        parts.push(
          { type: "text", text: `Audio from ${start} to ${end} s` },
          { type: "audio", mimeType: "audio/wav", base64 },
        );
      } catch (error) {
        if (!isVideo) throw error;
        parts.push({ type: "text", text: "Frames only. The audio track could not be decoded for this range." });
      }
    } else if (isVideo)
      parts.push({ type: "text", text: meta.audio ? "Frames only." : "This video has no audio track." });

    return parts;
  });
}
