import { resolve } from "node:path";
import { processGovernor } from "@canopy/process-governor";

// Keep a screen's worth of equal intervals. Pairwise maxima let us double
// their width in place without losing transients or knowing the duration.
const SCREEN_COLUMNS = 2048;

async function envelope(stream: ReadableStream<Uint8Array>): Promise<number[]> {
  const peaks: number[] = [];
  let width = 1;
  let count = 0;
  let peak = 0;

  for await (const chunk of stream) {
    // Interleaved unsigned PCM keeps peaks even when stereo channels cancel in mono.
    for (const sample of chunk) {
      peak = Math.max(peak, Math.abs(sample - 128));
      count++;

      if (count < width) continue;

      peaks.push(peak / 128);
      peak = 0;
      count = 0;

      if (peaks.length === 2 * SCREEN_COLUMNS) {
        for (let i = 0; i < SCREEN_COLUMNS; i++) {
          // SAFETY: All pairs exist, and each write precedes the next unread pair.
          peaks[i] = Math.max(peaks[2 * i]!, peaks[2 * i + 1]!);
        }

        peaks.length = SCREEN_COLUMNS;
        width *= 2;
      }
    }
  }

  if (count) peaks.push(peak / 128);

  return peaks;
}

async function readOutput<T>(
  argv: string[],
  read: (stream: ReadableStream<Uint8Array>) => Promise<T>,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();

  const child = Bun.spawn(argv, {
    env: { SystemRoot: process.env["SystemRoot"], LANG: "C" },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    windowsHide: true,
  });

  const stop = () => child.kill("SIGKILL");
  signal?.addEventListener("abort", stop, { once: true });

  try {
    const result = await read(child.stdout);
    const code = await child.exited;
    signal?.throwIfAborted();

    return code === 0 ? result : undefined;
  } finally {
    signal?.removeEventListener("abort", stop);

    if (child.exitCode === null && child.signalCode === null) stop();
    await child.exited;
  }
}

async function decode(ffmpeg: string, path: string, signal?: AbortSignal) {
  const input = ["-protocol_whitelist", "file", "-f", "mov", "-threads", "1", "-i", resolve(path)];
  const filters = ["aresample=async=1:first_pts=0"];
  const probe = Bun.which("ffprobe");

  // An audio track may end before the last video frame. Keep that silence on
  // the timeline when container timing is available, without trimming any audio.
  if (probe) {
    const duration = await readOutput(
      [probe, "-show_entries", "format=duration", "-of", "csv=p=0", ...input],
      async (stream) => Number(await new Response(stream).text()),
      signal,
    );

    if (duration && Number.isFinite(duration) && duration > 0) filters.push(`apad=whole_dur=${duration}`);
  }

  const output = ["-map", "0:a:0", "-filter_threads", "1", "-af", filters.join(","), "-f", "u8", "pipe:1"];
  const peaks = await readOutput([ffmpeg, "-nostdin", ...input, ...output], envelope, signal);

  return peaks?.length ? peaks : undefined;
}

export async function mixPeaks(path: string, signal?: AbortSignal): Promise<readonly number[] | undefined> {
  signal?.throwIfAborted();
  const ffmpeg = Bun.which("ffmpeg");

  if (!ffmpeg) return undefined;

  try {
    return await processGovernor.run({ kind: "utility", ...(signal && { signal }) }, () =>
      decode(ffmpeg, path, signal),
    );
  } catch {
    signal?.throwIfAborted();

    return undefined;
  }
}
