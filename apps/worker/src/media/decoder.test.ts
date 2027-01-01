import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDirs } from "@canopy/testing";
import sharp from "sharp";
import { readMedia } from "./index.ts";

const directory = tempDirs();

test("media reads reject a different thread's file before opening the decoder", async () => {
  const root = directory("canopy-recording-");
  const cwd = join(root, "workspace");
  mkdirSync(cwd);
  writeFileSync(join(root, "private.wav"), "private");
  await expect(readMedia("listen_audio", { path: "../private.wav" }, { cwd, roots: [cwd] }, true)).rejects.toThrow(
    "outside the thread",
  );
});

test.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))(
  "worker samples the selected video interval and returns aligned audio only for supported models",
  async () => {
    const cwd = directory("canopy-recording-");
    const scope = { cwd, roots: [cwd] };
    const path = "demo.mp4";

    const generated = Bun.spawnSync(
      [
        "ffmpeg",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=red:s=320x240:r=10:d=1",
        "-f",
        "lavfi",
        "-i",
        "color=c=blue:s=320x240:r=10:d=1",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=2",
        "-filter_complex",
        "[0:v][1:v]concat=n=2:v=1:a=0[v]",
        "-map",
        "[v]",
        "-map",
        "2:a",
        "-c:v",
        "mpeg4",
        "-c:a",
        "aac",
        path,
      ],
      { cwd },
    );

    expect(generated.stderr.toString()).toBe("");
    expect(generated.exitCode).toBe(0);
    const args = { path, start: 0.5, end: 1.5, fps: 2, maxEdge: 160 };
    const parts = await readMedia("view_video", args, scope, true);
    expect(parts.map((p) => (p.type === "text" ? p.text : p.mimeType))).toEqual([
      "Frame at 0.500 s",
      "image/jpeg",
      "Frame at 1.000 s",
      "image/jpeg",
      "Audio from 0.5 to 1.5 s",
      "audio/wav",
    ]);
    const colors = [];

    for (const p of parts) {
      if (p.type === "image") {
        const frame = sharp(Buffer.from(p.base64, "base64"));
        expect((await frame.metadata()).width).toBe(160);
        const pixel = await frame.resize(1, 1).raw().toBuffer();
        colors.push(pixel[0]! > pixel[2]! ? "red" : "blue");
      } else if (p.type === "audio") {
        const wav = Buffer.from(p.base64, "base64");
        expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
        expect(wav.readUInt32LE(24)).toBe(16000);
        expect(wav.readUInt32LE(40)).toBe(32000);
        expect(wav.byteLength).toBe(32044);
        expect(wav.subarray(44).some((b) => b !== 0)).toBe(true);
      }
    }

    expect(colors).toEqual(["red", "blue"]);
    const silent = await readMedia("view_video", args, scope, false);
    expect(silent.filter((p) => p.type === "image")).toHaveLength(2);
    expect(silent.some((p) => p.type === "audio")).toBe(false);
    await expect(readMedia("listen_audio", { path }, scope, false)).rejects.toThrow("does not accept audio");
  },
);
