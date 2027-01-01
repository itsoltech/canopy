import type { ui } from "@canopy/contracts";
import type { VideoApi } from "./video-read";
import { extractVideoFrame } from "./video-stream";

const retryAt = new WeakMap<VideoApi, Map<string, number>>();
let pending = Promise.resolve();

// Skip a brief fade-in. For high bitrates leave room for the index and the decoder's read-ahead.
function posterTime(file: ui.Attachment) {
  const bytes = Number(file.sizeBytes);

  if (!bytes || !file.durationMs) return 0;
  const fraction = Math.min(0.2, (384 * 1024) / bytes);

  return Math.min(300, Math.floor(fraction * file.durationMs));
}

/** Skip tiles scrolled past quickly, then decode one visible cache miss at a time. */
export async function readVideoPoster(api: VideoApi, file: ui.Attachment, signal: AbortSignal) {
  await new Promise((resolve) => setTimeout(resolve, 180));
  signal.throwIfAborted();

  const task = pending.then(async () => {
    signal.throwIfAborted();
    const failures = retryAt.get(api) ?? new Map<string, number>();

    if ((failures.get(file.id) ?? 0) > Date.now()) throw new Error("Video preview unavailable");
    failures.delete(file.id);

    try {
      return await extractVideoFrame(api, file.id, posterTime(file), signal);
    } catch (error) {
      if (!signal.aborted) {
        failures.set(file.id, Date.now() + 60_000);
        retryAt.set(api, failures);

        if (failures.size > 64) {
          const oldest = failures.keys().next().value;

          if (oldest !== undefined) failures.delete(oldest);
        }
      }

      throw error;
    }
  });

  pending = task.then(
    () => {},
    () => {},
  );

  return task;
}
